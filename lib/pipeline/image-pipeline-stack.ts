/**
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: MIT-0
 *
 * image-pipeline-stack - stateless resources stack to build dev container
 * images.
 */

import * as codebuild from "aws-cdk-lib/aws-codebuild";
import {
  BasePipelineStack,
  BasePipelineStackProps,
  PipelineContext,
} from "./base-pipeline-stack";

export class ImagePipelineStack extends BasePipelineStack {
  protected configurePipeline(
    { pipeline, registry, createProject }: PipelineContext,
    props: BasePipelineStackProps
  ) {
    const amd64BuildProject = createProject("AMD64BuildProject", {
      buildImage: codebuild.LinuxBuildImage.AMAZON_LINUX_2_5,
      buildSpecPath: "./assets/buildspec/build.yml",
      description: "AMD64 build environment for devcontainers",
    });

    const arm64BuildProject = createProject("ARM64BuildProject", {
      buildSpecPath: "./assets/buildspec/build.yml",
      description: "ARM64 build environment for devcontainers",
    });

    const manifestBuildProject = createProject("ManifestBuildProject", {
      buildSpecPath: "./assets/buildspec/manifest.yml",
      description: "Multi-architecture manifest creation for devcontainers",
    });

    const testAmd64BuildProject = createProject("TestAMD64BuildProject", {
      buildImage: codebuild.LinuxBuildImage.AMAZON_LINUX_2_5,
      buildSpecPath: "./assets/buildspec/test.yml",
      description: `Test container images on AMD64 architecture`,
    });

    const testArm64BuildProject = createProject("TestARM64BuildProject", {
      buildSpecPath: "./assets/buildspec/test.yml",
      description: "Test container images on ARM64 architecture",
    });

    const releaseBuildProject = createProject("ReleaseBuildProject", {
      buildSpecPath: "./assets/buildspec/release.yml",
      description: "Release container images",
    });

    const environmentVariables: {
      [name: string]: codebuild.BuildEnvironmentVariable;
    } = {
      AWS_REGISTRY: { value: registry },
      AWS_REGISTRY_IMAGE: {
        value: `${registry}/${props.repository.repositoryName}`,
      },
      IMAGE_TAG: { value: "#{codepipeline.PipelineExecutionId}" },
    };

    pipeline.addStageActions("Build", [
      {
        actionName: "Build_ARM64",
        project: arm64BuildProject,
        environmentVariables: {
          ...environmentVariables,
          IMAGE_TAG_SUFFIX: { value: "-arm64" },
        },
      },
      {
        actionName: "Build_AMD64",
        project: amd64BuildProject,
        environmentVariables: {
          ...environmentVariables,
          IMAGE_TAG_SUFFIX: { value: "-amd64" },
        },
      },
    ]);

    pipeline.addStageActions("Manifest", [
      {
        actionName: "Create_Manifest",
        project: manifestBuildProject,
        environmentVariables,
      },
    ]);

    pipeline.addStageActions("Test", [
      {
        actionName: "Test_ARM64",
        project: testArm64BuildProject,
        environmentVariables,
      },
      {
        actionName: "Test_AMD64",
        project: testAmd64BuildProject,
        environmentVariables,
      },
    ]);

    pipeline.addStageActions("Release", [
      {
        actionName: "Release_Images",
        project: releaseBuildProject,
        environmentVariables: {
          ...environmentVariables,
          IMAGE_REPO_NAME: { value: props.repository.repositoryName },
        },
      },
    ]);
  }
}
