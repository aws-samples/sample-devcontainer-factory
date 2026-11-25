import * as cdk from "aws-cdk-lib";
import { Annotations, Match, Template } from "aws-cdk-lib/assertions";
import { AwsSolutionsChecks } from "cdk-nag";
import { buildFactory, DevcontainerFactory } from "../../lib/factory";

describe("buildFactory", () => {
  // The same names as the context in cdk.json.
  const namespace = "devcontainers";
  const images = ["base", "base-extended"];
  const features = ["aws-cli", "kiro-cli"];

  const repositoryNames = (stack: cdk.Stack) =>
    Object.values(
      Template.fromStack(stack).findResources("AWS::ECR::Repository")
    )
      .map((repository) => repository.Properties.RepositoryName)
      .sort();

  const expectTag = (stack: cdk.Stack, resourceType: string, value: string) =>
    Template.fromStack(stack).hasResourceProperties(resourceType, {
      Tags: Match.arrayWith([
        { Key: "cost-allocation:ApplicationId", Value: value },
      ]),
    });

  describe("with images and features", () => {
    let app: cdk.App;
    let factory: DevcontainerFactory;

    // Synthesize once: the tests below read the same cloud assembly.
    beforeAll(() => {
      app = new cdk.App();
      factory = buildFactory(app, { namespace, images, features });
      app.synth();
    });

    test("creates the warehouse and a pipeline stack per image and feature", () => {
      const stackIds = app.node.children
        .filter(cdk.Stack.isStack)
        .map((stack) => stack.node.id);

      expect(stackIds).toEqual([
        "WarehouseStack",
        "Feature-aws-cli-PipelineStack",
        "Feature-kiro-cli-PipelineStack",
        "Image-base-PipelineStack",
        "Image-base-extended-PipelineStack",
      ]);
      expect(factory.warehouse.node.id).toBe("WarehouseStack");
      expect(factory.imagePipelines.map((stack) => stack.node.id)).toEqual([
        "Image-base-PipelineStack",
        "Image-base-extended-PipelineStack",
      ]);
      expect(factory.featurePipelines.map((stack) => stack.node.id)).toEqual([
        "Feature-aws-cli-PipelineStack",
        "Feature-kiro-cli-PipelineStack",
      ]);
    });

    test("creates a repository per image and feature in the warehouse", () => {
      expect(repositoryNames(factory.warehouse)).toEqual([
        "devcontainers/features",
        "devcontainers/features/aws-cli",
        "devcontainers/features/kiro-cli",
        "devcontainers/images/base",
        "devcontainers/images/base-extended",
      ]);
    });

    test("makes every pipeline stack depend on the warehouse", () => {
      const pipelines = [
        ...factory.imagePipelines,
        ...factory.featurePipelines,
      ];

      expect(pipelines).toHaveLength(4);
      pipelines.forEach((stack) =>
        expect(stack.dependencies).toContain(factory.warehouse)
      );
    });

    test("tags every stack with its cost allocation id", () => {
      expectTag(
        factory.warehouse,
        "AWS::S3::Bucket",
        "devcontainers/warehouse"
      );
      factory.featurePipelines.forEach((stack, index) =>
        expectTag(
          stack,
          "AWS::CodeBuild::Project",
          `devcontainers/features/${features[index]}`
        )
      );
      factory.imagePipelines.forEach((stack, index) =>
        expectTag(
          stack,
          "AWS::CodeBuild::Project",
          `devcontainers/images/${images[index]}`
        )
      );
    });

    test("applies the cdk-nag AWS Solutions checks to the app", () => {
      const checks = cdk.Aspects.of(app).all.filter(
        (aspect) => aspect instanceof AwsSolutionsChecks
      );

      expect(checks).toHaveLength(1);
    });

    test("has no unsuppressed cdk-nag findings in any stack", () => {
      const stacks = [
        factory.warehouse,
        ...factory.imagePipelines,
        ...factory.featurePipelines,
      ];
      const rule = Match.stringLikeRegexp("AwsSolutions-.*");

      const findings = stacks.flatMap((stack) => {
        const annotations = Annotations.fromStack(stack);
        return [
          ...annotations.findError("*", rule),
          ...annotations.findWarning("*", rule),
        ].map(
          (finding) => `${stack.node.id} ${finding.id}: ${finding.entry.data}`
        );
      });

      expect(findings).toEqual([]);
    });
  });

  test("creates only the warehouse without images and features", () => {
    const app = new cdk.App();
    const factory = buildFactory(app, { namespace });

    expect(factory.imagePipelines).toEqual([]);
    expect(factory.featurePipelines).toEqual([]);
    expect(app.node.children.filter(cdk.Stack.isStack)).toHaveLength(1);
    expect(repositoryNames(factory.warehouse)).toEqual([]);
  });

  test("creates the features repository only when there are features", () => {
    const app = new cdk.App();
    const factory = buildFactory(app, { namespace, images: ["base"] });

    expect(repositoryNames(factory.warehouse)).toEqual([
      "devcontainers/images/base",
    ]);
  });

  test("throws error when namespace is not provided", () => {
    expect(() => buildFactory(new cdk.App(), { namespace: "" })).toThrow(
      "Namespace property is required"
    );
  });
});
