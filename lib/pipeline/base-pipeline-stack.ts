/**
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: MIT-0
 *
 * (abstract) pipeline-stack - stateless resources stack to build dev container
 * images or features.
 */

import * as cdk from "aws-cdk-lib";
import * as codebuild from "aws-cdk-lib/aws-codebuild";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as iam from "aws-cdk-lib/aws-iam";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as ssm from "aws-cdk-lib/aws-ssm";
import { Construct } from "constructs";
import { BuildProject } from "../constructs/build-project";
import { S3EventPipeline } from "../constructs/s3-event-pipeline";

export interface BasePipelineStackProps extends cdk.StackProps {
  /**
   * Resource name space (used as path)
   */
  readonly namespace: string;

  /**
   * Bucket to store the devcontainer source.
   */
  readonly sourceBucket: s3.IBucket;

  /**
   * Bucket used for artifacts.
   */
  readonly artifactBucket: s3.IBucket;

  /**
   * Repository to store the devcontainer image.
   */
  readonly repository: ecr.IRepository;

  /**
   * Identifier (e.g., container name or feature name)
   */
  readonly identifier: string;
}

export interface PipelineContext {
  readonly pipeline: S3EventPipeline;
  readonly buildRole: iam.Role;
  readonly registry: string;
  readonly createProject: (
    id: string,
    options: {
      description: string;
      buildSpecPath: string;
      buildImage?: codebuild.IBuildImage;
    }
  ) => codebuild.IProject;
}

export abstract class BasePipelineStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: BasePipelineStackProps) {
    super(scope, id, props);

    if (!props.namespace) throw new Error("namespace property is required");
    if (!props.identifier) throw new Error("identifier property is required");

    const { artifactBucket, identifier, namespace, sourceBucket, repository } =
      props;

    const registry = `${this.account}.dkr.ecr.${this.region}.amazonaws.com`;
    const path = `/${namespace}/${identifier}/`;
    const sourceBucketKey = `${namespace}/${identifier}.zip`;

    const buildRole = new iam.Role(this, "BuildRole", {
      path,
      description: "Shared build role for CodeBuild",
      assumedBy: new iam.ServicePrincipal("codebuild.amazonaws.com"),
    });

    sourceBucket.grantRead(buildRole, sourceBucketKey);

    // Allow build role to push to their ECR
    repository.grantPush(buildRole);

    // Allow build role to consume other (base) images and features
    buildRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          "ecr:BatchCheckLayerAvailability",
          "ecr:BatchGetImage",
          "ecr:GetDownloadUrlForLayer",
          "ecr:ListImages",
        ],
        resources: [
          this.formatArn({
            service: "ecr",
            resource: "repository",
            resourceName: `${namespace}/*`,
          }),
        ],
      })
    );

    const pipelineRole = new iam.Role(this, "PipelineRole", {
      path,
      description: "Shared pipeline role for CodePipeline",
      assumedBy: new iam.ServicePrincipal("codepipeline.amazonaws.com"),
    });

    // Create an s3 event pipeline
    const pipeline = new S3EventPipeline(this, "Pipeline", {
      role: pipelineRole,
      artifactBucket,
      sourceBucket,
      sourceBucketKey,
    });

    // Publish the pipeline name for use in CI.
    const { pipelineName } = pipeline.pipeline;
    const description = `Pipeline for ${identifier}`;
    new cdk.CfnOutput(this, "PipelineNameOutput", {
      value: pipelineName,
      description,
    });
    new ssm.StringParameter(this, "PipelineNameParameter", {
      parameterName: path + "pipeline/name",
      stringValue: pipelineName,
      description,
    });

    // Configure pipeline (implemented by subclasses)
    this.configurePipeline(
      {
        pipeline,
        buildRole,
        registry,
        createProject: (id, options) =>
          new BuildProject(this, id, {
            role: buildRole,
            encryptionKey: artifactBucket.encryptionKey,
            buildImage: options.buildImage,
            computeType: codebuild.ComputeType.LARGE,
            buildSpecPath: options.buildSpecPath,
            description: `[${identifier}] ${options.description}`,
          }).project,
      },
      props
    );

    // The wildcards of the two roles come from CDK grants and from CodeBuild,
    // except the pull access to the repositories of the namespace, which is
    // written above. cdk-nag cannot name the findings here, because their ids
    // carry the bootstrap qualifier, the namespace and the exports of the
    // warehouse stack. The unit tests list the findings that were reviewed, so a
    // new wildcard in a role fails a test. A wildcard anywhere else in the stack
    // is not acknowledged and fails synthesis.
    cdk.Validations.of(buildRole).acknowledge({
      id: "AwsSolutions-IAM5",
      reason:
        "CDK and CodeBuild generate these wildcards: the default s3:GetObject*, s3:GetBucket*, s3:List*, kms:ReEncrypt* and kms:GenerateDataKey* actions of the grants on the source, asset and artifact buckets and on the artifact key, the object paths (/*) of the asset and artifact buckets, a log group and a report group pattern for each project, and ecr:GetAuthorizationToken, which only works on all resources. The one hand-written wildcard is the pull access to the repositories of the namespace, which lets a build use the other images and features of the factory.",
    });
    cdk.Validations.of(pipelineRole).acknowledge({
      id: "AwsSolutions-IAM5",
      reason:
        "CDK generates these wildcards. CodePipeline reads the source bucket and reads and writes the artifact bucket and its key, and the CDK grants use the default s3:GetObject*, s3:GetBucket*, s3:List*, s3:DeleteObject*, s3:Abort*, kms:ReEncrypt* and kms:GenerateDataKey* actions and the object path (/*) of the artifact bucket.",
    });
  }

  /**
   * Adds the projects and the stages of the pipeline. The constructor of this
   * class calls it before the constructor of the subclass has run, so it must
   * use its parameters and not fields of the subclass.
   */
  protected abstract configurePipeline(
    context: PipelineContext,
    props: BasePipelineStackProps
  ): void;
}
