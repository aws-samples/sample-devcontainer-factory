/**
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: MIT-0
 *
 * factory - composes the warehouse and the image and feature pipeline stacks
 * of a devcontainer factory app, with their cdk-nag checks and tags.
 */

import * as cdk from "aws-cdk-lib";
import { AwsSolutionsChecks } from "cdk-nag";
import { FeaturePipelineStack, ImagePipelineStack } from "./pipeline";
import { WarehouseStack } from "./warehouse-stack";

export interface DevcontainerFactoryProps {
  /**
   * Resource name space (used as path)
   */
  readonly namespace: string;

  /**
   * Names of the devcontainer images to build, one pipeline stack per image.
   *
   * @default - No images.
   */
  readonly images?: string[];

  /**
   * Names of the devcontainer features to build, one pipeline stack per
   * feature.
   *
   * @default - No features.
   */
  readonly features?: string[];
}

export interface DevcontainerFactory {
  /**
   * Stack with the stateful resources (buckets, keys and repositories).
   */
  readonly warehouse: WarehouseStack;

  /**
   * One pipeline stack per image, in the order of the images.
   */
  readonly imagePipelines: ImagePipelineStack[];

  /**
   * One pipeline stack per feature, in the order of the features.
   */
  readonly featurePipelines: FeaturePipelineStack[];
}

/**
 * Creates the warehouse stack and a pipeline stack for each image and
 * feature in the app, and validates the app with the cdk-nag AWS Solutions
 * checks. A finding that is not acknowledged fails synthesis.
 */
export function buildFactory(
  app: cdk.App,
  props: DevcontainerFactoryProps
): DevcontainerFactory {
  const { namespace, images = [], features = [] } = props;

  cdk.Validations.of(app).addPlugins(new AwsSolutionsChecks(app));

  /**
   * Create a single devcontainer warehouse for Amazon S3 buckets and KMS keys
   * omit ECR repository. Devcontainer images and features may be removed, this
   * stack must persist.
   */
  const warehouseStack = new WarehouseStack(app, "WarehouseStack", {
    namespace,
  });
  // The function that S3 bucket notifications create uses the AWS managed
  // policy AWSLambdaBasicExecutionRole. Acknowledged on its role only.
  const notificationsHandler = warehouseStack.node.findChild(
    "BucketNotificationsHandler050a0587b7544547bf325f094a3db834"
  );
  cdk.Validations.of(notificationsHandler.node.findChild("Role")).acknowledge({
    id: "AwsSolutions-IAM4",
    reason: "CDK custom resource.",
  });

  cdk.Validations.of(warehouseStack).acknowledge({
    id: "AwsSolutions-KMS5",
    reason: "Enable for reg. compliance.",
  });

  cdk.Tags.of(warehouseStack).add(
    "cost-allocation:ApplicationId",
    `${namespace}/warehouse`
  );

  const featurePipelines: FeaturePipelineStack[] = [];
  if (features.length) {
    // Features use top-level repo to enable semantic versioning
    warehouseStack.createRepository("Repository-Features", "features");

    features.forEach((feature) => {
      const identifier = `features/${feature}`;
      const pipelineStack = new FeaturePipelineStack(
        app,
        `Feature-${feature}-PipelineStack`,
        {
          namespace,
          identifier,
          sourceBucket: warehouseStack.sourceBucket,
          artifactBucket: warehouseStack.artifactBucket,
          repository: warehouseStack.createRepository(
            `Repository-${feature}`,
            identifier
          ),
        }
      );

      pipelineStack.addStackDependency(warehouseStack);
      cdk.Validations.of(pipelineStack).acknowledge({
        id: "AwsSolutions-IAM5",
        reason: "Partial-wildcard statements managed by CDK grant().",
      });

      cdk.Tags.of(pipelineStack).add(
        "cost-allocation:ApplicationId",
        `${namespace}/features/${feature}`
      );
      featurePipelines.push(pipelineStack);
    });
  }

  const imagePipelines: ImagePipelineStack[] = [];
  images.forEach((image) => {
    const identifier = `images/${image}`;
    const pipelineStack = new ImagePipelineStack(
      app,
      `Image-${image}-PipelineStack`,
      {
        namespace,
        identifier,
        sourceBucket: warehouseStack.sourceBucket,
        artifactBucket: warehouseStack.artifactBucket,
        repository: warehouseStack.createRepository(
          `Repository-${image}`,
          identifier
        ),
      }
    );

    pipelineStack.addStackDependency(warehouseStack);
    cdk.Validations.of(pipelineStack).acknowledge({
      id: "AwsSolutions-IAM5",
      reason: "Wildcard statements managed by grant().",
    });

    cdk.Tags.of(pipelineStack).add(
      "cost-allocation:ApplicationId",
      `${namespace}/images/${image}`
    );
    imagePipelines.push(pipelineStack);
  });

  return { warehouse: warehouseStack, imagePipelines, featurePipelines };
}
