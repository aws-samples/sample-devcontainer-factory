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

  /**
   * Name of an existing S3 bucket that receives the server access logs of the
   * source and artifact buckets. See `WarehouseStackProps.accessLogsBucketName`
   * for what the bucket must allow.
   *
   * @default - The buckets do not log their requests.
   */
  readonly accessLogsBucketName?: string;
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
  const { namespace, images = [], features = [], accessLogsBucketName } = props;

  cdk.Validations.of(app).addPlugins(new AwsSolutionsChecks(app));

  /**
   * Create a single devcontainer warehouse for Amazon S3 buckets and KMS keys
   * omit ECR repository. Devcontainer images and features may be removed, this
   * stack must persist.
   */
  const warehouseStack = new WarehouseStack(app, "WarehouseStack", {
    namespace,
    accessLogsBucketName,
  });
  cdk.Tags.of(warehouseStack).add(
    "cost-allocation:ApplicationId",
    `${namespace}/warehouse`
  );

  const featurePipelines: FeaturePipelineStack[] = [];
  if (features.length) {
    // Features use top-level repo to enable semantic versioning
    warehouseStack.createFeatureRepository("Repository-Features", "features");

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
          repository: warehouseStack.createFeatureRepository(
            `Repository-${feature}`,
            identifier
          ),
        }
      );

      pipelineStack.addStackDependency(warehouseStack);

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
        repository: warehouseStack.createImageRepository(
          `Repository-${image}`,
          identifier
        ),
      }
    );

    pipelineStack.addStackDependency(warehouseStack);

    cdk.Tags.of(pipelineStack).add(
      "cost-allocation:ApplicationId",
      `${namespace}/images/${image}`
    );
    imagePipelines.push(pipelineStack);
  });

  return { warehouse: warehouseStack, imagePipelines, featurePipelines };
}
