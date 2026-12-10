/**
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: MIT-0
 *
 * warehouse-stack - stateful resources stack for S3, KMS
 * keys, and ECR repository.
 */

import * as cdk from "aws-cdk-lib";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as iam from "aws-cdk-lib/aws-iam";
import * as kms from "aws-cdk-lib/aws-kms";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

export interface WarehouseStackProps extends cdk.StackProps {
  /**
   * Resource name space (used as path)
   */
  readonly namespace: string;

  /**
   * How long the artifact bucket keeps a pipeline artifact, and how long the
   * source bucket keeps a source file after a newer upload replaces it. The
   * newest source file stays.
   *
   * @default - 7 days
   */
  readonly expiration?: cdk.Duration;

  /**
   * Existing S3 bucket that receives the server access logs of the
   * source and artifact buckets, under `<namespace>/source/` and
   * `<namespace>/artifact/`.
   *
   * @default - The buckets do not log their requests.
   */
  readonly accessLogsBucketName?: string;

  /**
   * Whether to protect the stack from deletion.
   *
   * @default true
   */
  readonly terminationProtection?: boolean;
}

export class WarehouseStack extends cdk.Stack {
  readonly namespace: string;
  readonly sourceBucket: s3.IBucket;
  readonly artifactBucket: s3.IBucket;
  readonly repositoryKey: kms.IKey;
  readonly buildRole: iam.IRole;
  readonly pipelineRole: iam.IRole;
  readonly repository?: ecr.IRepository;

  constructor(scope: Construct, id: string, props: WarehouseStackProps) {
    super(scope, id, {
      ...props,
      terminationProtection: props.terminationProtection ?? true,
    });

    if (!props.namespace) throw new Error("Namespace property is required");
    this.namespace = props.namespace;

    const accessLogsBucket = props.accessLogsBucketName
      ? s3.Bucket.fromBucketName(
          this,
          "AccessLogsBucket",
          props.accessLogsBucketName
        )
      : undefined;

    // Create shared buckets for the pipeline(s)
    const { expiration = cdk.Duration.days(7) } = props;

    // The source file stays for as long as it is the newest upload, because
    // the pipeline builds from it. The versions that a new upload replaced
    // expire.
    this.sourceBucket = this.createBucket("SourceBucket", {
      lifecycleRules: [
        {
          id: "DeleteOldVersions",
          noncurrentVersionExpiration: expiration,
          expiredObjectDeleteMarker: true,
          abortIncompleteMultipartUploadAfter: cdk.Duration.days(1),
        },
      ],
      accessLogsBucket,
      accessLogsPrefix: `${this.namespace}/source/`,
    });

    // The artifacts of a pipeline expire after `expiration`. A delete marker
    // cannot share a rule with an expiration, so a second rule removes the
    // hidden versions after a day, and the markers that are left.
    this.artifactBucket = this.createBucket("ArtifactBucket", {
      lifecycleRules: [
        {
          id: "DeleteOldFiles",
          expiration,
          abortIncompleteMultipartUploadAfter: cdk.Duration.days(1),
        },
        {
          id: "DeleteOldVersions",
          noncurrentVersionExpiration: cdk.Duration.days(1),
          expiredObjectDeleteMarker: true,
        },
      ],
      accessLogsBucket,
      accessLogsPrefix: `${this.namespace}/artifact/`,
    });

    // The buckets send their events to EventBridge, and CDK adds one function
    // that configures this for both of them, with an AWS managed policy on its
    // role. CDK owns that function, so this code does not look for it. The
    // finding is acknowledged for the stack, for that one policy: any other
    // managed policy still fails.
    cdk.Validations.of(this).acknowledge({
      id: "AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]",
      reason:
        "CDK creates one function to configure the bucket notifications and gives its role AWSLambdaBasicExecutionRole, which only allows writing logs. This stack has no other function. Replacing the role would mean owning the role of a function that CDK manages.",
    });

    new cdk.CfnOutput(this, "SourceBucketName", {
      value: this.sourceBucket.bucketName,
      description: "Used to store the devcontainer source files (.zip)",
    });

    // Create a single key to be used by all ECR repositories.
    this.repositoryKey = new kms.Key(this, "RepositoryKey", {
      alias: `${this.namespace}/RepositoryKey`,
      description: "Devcontainers ECR repository key",
    });
    cdk.Validations.of(this.repositoryKey).acknowledge({
      id: "AwsSolutions-KMS5",
      reason:
        "Rotation is off on purpose: it adds cost, and this key only encrypts the ECR repositories. Revisit if a governance requirement asks for it.",
    });
  }

  private createBucket(
    id: string,
    options: {
      lifecycleRules: s3.LifecycleRule[];
      accessLogsBucket?: s3.IBucket;
      accessLogsPrefix: string;
    }
  ) {
    const { accessLogsBucket, accessLogsPrefix } = options;
    const bucket = new s3.Bucket(this, id, {
      encryption: s3.BucketEncryption.KMS,
      enforceSSL: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      eventBridgeEnabled: true,
      versioned: true,
      serverAccessLogsBucket: accessLogsBucket,
      serverAccessLogsPrefix: accessLogsBucket ? accessLogsPrefix : undefined,
      lifecycleRules: options.lifecycleRules,
    });

    if (!accessLogsBucket) {
      cdk.Validations.of(bucket).acknowledge({
        id: "AwsSolutions-S1",
        reason:
          "The bucket logs only when the accessLogsBucketName context names a bucket for the logs. This sample creates none, and a bucket that logs into itself causes an infinite loop of logs.",
      });
    }
    return bucket;
  }

  public createImageRepository(id: string, repositoryName: string) {
    return this.createRepository(id, repositoryName, {
      imageTagMutability: ecr.TagMutability.IMMUTABLE_WITH_EXCLUSION,
      imageTagMutabilityExclusionFilters: [
        ecr.ImageTagMutabilityExclusionFilter.wildcard("latest"),
        ecr.ImageTagMutabilityExclusionFilter.wildcard("dev-*"),
      ],
      lifecycleRules: [
        { tagPrefixList: ["dev-"], maxImageAge: cdk.Duration.days(30) },
        { maxImageCount: 10 },
      ],
    });
  }

  public createFeatureRepository(id: string, repositoryName: string) {
    return this.createRepository(id, repositoryName, {
      imageTagMutability: ecr.TagMutability.MUTABLE,
      lifecycleRules: [
        {
          description: "Expire untagged images",
          tagStatus: ecr.TagStatus.UNTAGGED,
          maxImageAge: cdk.Duration.days(30),
        },
      ],
    });
  }

  private createRepository(
    id: string,
    repositoryName: string,
    props: Partial<ecr.RepositoryProps>
  ) {
    return new ecr.Repository(this, id, {
      repositoryName: `${this.namespace}/${repositoryName}`,
      encryptionKey: this.repositoryKey,
      imageScanOnPush: true,
      ...props,
    });
  }
}
