/**
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: MIT-0
 *
 * warehouse-stack - stateful resources stack for S3, KMS keys and ECR
 * repositories.
 */

import * as cdk from "aws-cdk-lib";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as kms from "aws-cdk-lib/aws-kms";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

export interface WarehouseStackProps extends cdk.StackProps {
  /**
   * Resource name space (used as path)
   */
  readonly namespace: string;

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
  readonly sourceBucket: s3.IBucket;
  readonly artifactBucket: s3.IBucket;
  private readonly namespace: string;
  private readonly repositoryKey: kms.IKey;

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

    const expiration = cdk.Duration.days(7);

    // The newest source file stays, the pipeline builds from it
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
    // An upload sends an event to EventBridge, which starts the pipelines.
    this.sourceBucket.enableEventBridgeNotification();

    // Two rules: a rule that removes delete markers cannot also expire objects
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

    // CDK adds the function for the EventBridge notification under the stack,
    // so an acknowledgment on the source bucket would not cover its role.
    cdk.Validations.of(this).acknowledge({
      id: "AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]",
      reason:
        "CDK creates one function to configure the EventBridge notification of the source bucket and gives its role AWSLambdaBasicExecutionRole, which only allows writing logs. This stack has no other function, and CDK owns this one.",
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
        "Rotation is off on purpose; revisit if regulatory requirement asks for it.",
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
    const { accessLogsBucket, accessLogsPrefix, lifecycleRules } = options;
    const bucket = new s3.Bucket(this, id, {
      encryption: s3.BucketEncryption.KMS,
      enforceSSL: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      versioned: true,
      serverAccessLogsBucket: accessLogsBucket,
      serverAccessLogsPrefix: accessLogsBucket ? accessLogsPrefix : undefined,
      lifecycleRules,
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
      // A rule cannot expire an image that an earlier rule selects. A released
      // image keeps its dev- tag, so the releases come first.
      lifecycleRules: [
        {
          description: "Keep the newest releases",
          tagPrefixList: ["v"],
          maxImageCount: 52,
        },
        { tagPrefixList: ["dev-"], maxImageAge: cdk.Duration.days(30) },
      ],
    });
  }

  public createFeatureRepository(id: string, repositoryName: string) {
    return this.createRepository(id, repositoryName, {
      imageTagMutability: ecr.TagMutability.MUTABLE,
    });
  }

  private createRepository(
    id: string,
    repositoryName: string,
    props: Partial<ecr.RepositoryProps>
  ) {
    const repository = new ecr.Repository(this, id, {
      repositoryName: `${this.namespace}/${repositoryName}`,
      encryptionKey: this.repositoryKey,
      imageScanOnPush: true,
      ...props,
    });
    repository.addLifecycleRule({
      description: "Expire untagged images",
      tagStatus: ecr.TagStatus.UNTAGGED,
      maxImageAge: cdk.Duration.days(7),
    });
    return repository;
  }
}
