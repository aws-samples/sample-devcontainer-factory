/**
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: MIT-0
 *
 * feature-pipeline-stack - stateless resources stack to build dev container
 * features.
 */

import * as iam from "aws-cdk-lib/aws-iam";
import {
  BasePipelineStack,
  BasePipelineStackProps,
  PipelineContext,
} from "./base-pipeline-stack";

export class FeaturePipelineStack extends BasePipelineStack {
  protected configurePipeline(
    { buildRole, pipeline, registry, createProject }: PipelineContext,
    props: BasePipelineStackProps
  ) {
    // To support semantic versioning, enable write access to parent repo.
    buildRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          "ecr:InitiateLayerUpload",
          "ecr:ListImages",
          "ecr:PutImage",
          "ecr:UploadLayerPart",
          "ecr:CompleteLayerUpload",
        ],
        resources: [
          this.formatArn({
            service: "ecr",
            resource: `repository/${props.namespace}`,
            resourceName: "features",
          }),
        ],
      })
    );

    const buildProject = createProject("BuildProject", {
      buildSpecPath: "./assets/buildspec/feature.yml",
      description: "Build environment for devcontainer features",
    });

    pipeline.addStageActions("Publish", [
      {
        actionName: "Publish",
        project: buildProject,
        environmentVariables: {
          AWS_REGISTRY: { value: registry },
          NAMESPACE: { value: `${props.namespace}/features` },
        },
      },
    ]);
  }
}
