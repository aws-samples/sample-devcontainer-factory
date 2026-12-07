import * as fs from "fs";
import * as path from "path";
import * as cdk from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import * as kms from "aws-cdk-lib/aws-kms";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Match, Template } from "aws-cdk-lib/assertions";
import { buildFactory, DevcontainerFactory } from "../../lib/factory";

// The part of validation-report.json that the tests read. CDK writes the report
// into the cloud assembly, with an entry for each validation plugin that has
// something to report.
interface ValidationReport {
  pluginReports: {
    pluginName: string;
    violations?: {
      ruleName: string;
      violatingConstructs: { constructPath: string }[];
    }[];
  }[];
}

/**
 * The cdk-nag AWS Solutions findings of a cloud assembly, as
 * "rule: construct path".
 */
const awsSolutionsFindings = (directory: string): string[] => {
  const report: ValidationReport = JSON.parse(
    fs.readFileSync(path.join(directory, "validation-report.json"), "utf8")
  );
  return report.pluginReports
    .filter((plugin) => plugin.pluginName === "AwsSolutions")
    .flatMap((plugin) => plugin.violations ?? [])
    .flatMap((violation) =>
      violation.violatingConstructs.map(
        (construct) => `${violation.ruleName}: ${construct.constructPath}`
      )
    );
};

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
    let directory: string;

    // Synthesize once: the tests below read the same cloud assembly. A cdk-nag
    // finding that is not acknowledged makes synthesis throw, here.
    beforeAll(() => {
      app = new cdk.App();
      factory = buildFactory(app, { namespace, images, features });
      directory = app.synth().directory;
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

    test("has no unacknowledged cdk-nag findings in any stack", () => {
      // The plugin only appears in the report when it has findings, so the
      // next test shows that it runs.
      expect(awsSolutionsFindings(directory)).toEqual([]);
    });
  });

  describe("fails synthesis on a cdk-nag finding that is not acknowledged", () => {
    // Adds one resource that breaks `rule` and expects exactly `findings`, so an
    // acknowledgment that is wider than it should be shows up as a missing finding.
    const failsWith = (
      add: (factory: DevcontainerFactory) => void,
      rule: string,
      findings: string[]
    ) => {
      const app = new cdk.App();
      const factory = buildFactory(app, { namespace, images: ["base"] });
      add(factory);
      // CDK prints the report of a failed validation with console.error.
      const printed = jest.spyOn(console, "error").mockImplementation(() => {});

      try {
        expect(() => app.synth()).toThrow(rule);
      } finally {
        printed.mockRestore();
      }

      expect(awsSolutionsFindings(app.outdir)).toEqual(findings);
    };

    test("a bucket without server access logs", () =>
      failsWith(
        (factory) => {
          new s3.Bucket(factory.warehouse, "NonCompliantBucket", {
            enforceSSL: true,
          });
        },
        "AwsSolutions-S1",
        ["AwsSolutions-S1: WarehouseStack/NonCompliantBucket/Resource"]
      ));

    // Rotation is off on the repository key on purpose, and only on that key.
    test("a key without rotation next to the repository key", () =>
      failsWith(
        (factory) => {
          new kms.Key(factory.warehouse, "NonCompliantKey");
        },
        "AwsSolutions-KMS5",
        ["AwsSolutions-KMS5: WarehouseStack/NonCompliantKey/Resource"]
      ));

    // One managed policy is acknowledged in the warehouse stack, for the function
    // that CDK adds to configure the bucket notifications, not every one.
    test("another managed policy in the warehouse stack", () =>
      failsWith(
        (factory) => {
          new iam.Role(factory.warehouse, "NonCompliantRole", {
            assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
            managedPolicies: [
              iam.ManagedPolicy.fromAwsManagedPolicyName(
                "AmazonS3ReadOnlyAccess"
              ),
            ],
          });
        },
        "AwsSolutions-IAM4",
        [
          "AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/AmazonS3ReadOnlyAccess]: WarehouseStack/NonCompliantRole/Resource",
        ]
      ));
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
