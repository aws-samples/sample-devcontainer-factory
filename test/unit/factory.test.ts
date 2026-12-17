import * as fs from "fs";
import * as path from "path";
import * as cdk from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import * as kms from "aws-cdk-lib/aws-kms";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Match, Template } from "aws-cdk-lib/assertions";
import { rules } from "cdk-nag";
import { BuildProject } from "../../lib/constructs/build-project";
import { buildFactory, parseList } from "../../lib/factory";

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
 * The findings of a cloud assembly as "rule: construct path", of every
 * validation plugin or of the one that is named.
 */
const validationFindings = (directory: string, plugin?: string): string[] => {
  const report: ValidationReport = JSON.parse(
    fs.readFileSync(path.join(directory, "validation-report.json"), "utf8")
  );
  return report.pluginReports
    .filter((entry) => plugin === undefined || entry.pluginName === plugin)
    .flatMap((entry) => entry.violations ?? [])
    .flatMap((violation) =>
      violation.violatingConstructs.map(
        (construct) => `${violation.ruleName}: ${construct.constructPath}`
      )
    );
};

// The factory returns nothing, so the tests look the stacks up by id.
const stackNamed = (app: cdk.App, id: string) =>
  app.node.findChild(id) as cdk.Stack;

const pipelineStacks = (app: cdk.App) =>
  app.node.children
    .filter(cdk.Stack.isStack)
    .filter((stack) => stack.node.id !== "WarehouseStack");

describe("parseList", () => {
  test.each<[string | undefined, string[]]>([
    [undefined, []],
    ["", []],
    [" , ", []],
    ["base", ["base"]],
    [" base , python ", ["base", "python"]],
    ["base,,python,", ["base", "python"]],
  ])("turns %p into %p", (value, list) => {
    expect(parseList(value)).toEqual(list);
  });
});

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

  describe("with images and features", () => {
    let app: cdk.App;
    let warehouse: cdk.Stack;
    let directory: string;

    // Synthesize once: the tests below read the same cloud assembly. A cdk-nag
    // finding that is not acknowledged makes synthesis throw, here.
    beforeAll(() => {
      app = new cdk.App();
      buildFactory(app, { namespace, images, features });
      warehouse = stackNamed(app, "WarehouseStack");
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
    });

    test("creates a repository per image and feature in the warehouse", () => {
      expect(repositoryNames(warehouse)).toEqual([
        "devcontainers/features",
        "devcontainers/features/aws-cli",
        "devcontainers/features/kiro-cli",
        "devcontainers/images/base",
        "devcontainers/images/base-extended",
      ]);
    });

    test("has no finding of any validation plugin in any stack", () => {
      // A plugin only appears in the report when it has something to report,
      // so the tests below that fail synthesis show that cdk-nag runs. A
      // finding of CloudFormation Validate, such as E3050, does not fail
      // synthesis: only this test sees it.
      expect(validationFindings(directory)).toEqual([]);
    });

    test("starts each pipeline from <namespace>/<identifier>/source.zip", () => {
      const sourceKeys = (id: string) =>
        Object.values(
          Template.fromStack(stackNamed(app, id)).findResources(
            "AWS::Events::Rule"
          )
        ).map((rule) => rule.Properties.EventPattern.detail.object.key);

      expect(sourceKeys("Image-base-PipelineStack")).toEqual([
        ["devcontainers/images/base/source.zip"],
      ]);
      expect(sourceKeys("Feature-aws-cli-PipelineStack")).toEqual([
        ["devcontainers/features/aws-cli/source.zip"],
      ]);
    });

    test("runs the stages of each pipeline in order", () => {
      const stageNames = (id: string) =>
        Object.values(
          Template.fromStack(stackNamed(app, id)).findResources(
            "AWS::CodePipeline::Pipeline"
          )
        ).flatMap((pipeline) =>
          pipeline.Properties.Stages.map(
            (stage: { Name: string }) => stage.Name
          )
        );

      expect(stageNames("Image-base-PipelineStack")).toEqual([
        "Source",
        "Build",
        "Manifest",
        "Test",
        "Release",
      ]);
      expect(stageNames("Feature-aws-cli-PipelineStack")).toEqual([
        "Source",
        "Publish",
      ]);
    });

    test("protects the warehouse stack from deletion", () => {
      expect(warehouse.terminationProtection).toBe(true);
    });

    // AwsSolutions-IAM5 is acknowledged on the build role and the pipeline role
    // of every pipeline stack, so a wildcard that someone adds to one of them
    // does not fail synthesis. These are the findings that cdk-nag reports for
    // the two roles without that acknowledgment, as they were reviewed. A new
    // one fails here: review it, and say in the acknowledgment why it is needed.
    describe("wildcard permissions of the pipeline roles", () => {
      // The findings of cdk-nag's own rule for the default policy of a role.
      const wildcardFindings = (stack: cdk.Stack, roleId: string) => {
        const role = stack.node.findChild(roleId) as iam.Role;
        const policy = role.node.findChild("DefaultPolicy").node
          .defaultChild as cdk.CfnResource;
        const result = rules.iam.IAMNoWildcardPermissions(policy);
        return Array.isArray(result) ? [...result].sort() : [];
      };

      // The default actions of the CDK grants on the buckets and the artifact key.
      const grantActions = [
        "Action::kms:GenerateDataKey*",
        "Action::kms:ReEncrypt*",
        "Action::s3:GetBucket*",
        "Action::s3:GetObject*",
        "Action::s3:List*",
      ];
      // The objects of the artifact bucket, as the pipeline stacks import them:
      // the name of the export of its ARN, taken from the warehouse stack.
      const artifactObjects = () => {
        const [output] = Object.values(
          Template.fromStack(warehouse).findOutputs("*", {
            Value: {
              "Fn::GetAtt": [
                Match.stringLikeRegexp("^ArtifactBucket[0-9A-F]{8}$"),
                "Arn",
              ],
            },
          })
        );
        return `Resource::${output.Export.Name}/*`;
      };

      // CodeBuild adds a log group and a report group pattern for each project.
      const projectPatterns = (stack: cdk.Stack) =>
        stack.node.children
          .filter((child) => child instanceof BuildProject)
          .flatMap((child) => {
            const project = child.node.findChild("Project").node
              .defaultChild as cdk.CfnResource;
            const name = stack.getLogicalId(project);
            return [
              `Resource::arn:<AWS::Partition>:codebuild:<AWS::Region>:<AWS::AccountId>:report-group/<${name}>-*`,
              `Resource::arn:<AWS::Partition>:logs:<AWS::Region>:<AWS::AccountId>:log-group:/aws/codebuild/<${name}>:*`,
            ];
          });

      test("the build role has the reviewed wildcards", () => {
        expect(pipelineStacks(app)).toHaveLength(4);
        pipelineStacks(app).forEach((stack) =>
          expect(wildcardFindings(stack, "BuildRole")).toEqual(
            [
              ...grantActions,
              // ecr:GetAuthorizationToken only works on all resources.
              "Resource::*",
              artifactObjects(),
              // Written by hand: pull access to the other images and features.
              `Resource::arn:<AWS::Partition>:ecr:<AWS::Region>:<AWS::AccountId>:repository/${namespace}/*`,
              // CodeBuild reads the buildspec asset from the CDK assets bucket.
              `Resource::arn:<AWS::Partition>:s3:::cdk-${cdk.DefaultStackSynthesizer.DEFAULT_QUALIFIER}-assets-<AWS::AccountId>-<AWS::Region>/*`,
              ...projectPatterns(stack),
            ].sort()
          )
        );
      });

      test("the pipeline role has the reviewed wildcards", () => {
        pipelineStacks(app).forEach((stack) =>
          expect(wildcardFindings(stack, "PipelineRole")).toEqual(
            [
              ...grantActions,
              "Action::s3:Abort*",
              "Action::s3:DeleteObject*",
              artifactObjects(),
            ].sort()
          )
        );
      });
    });
  });

  describe("fails synthesis on a cdk-nag finding that is not acknowledged", () => {
    // Adds one resource that breaks `rule` and expects exactly `findings`, so an
    // acknowledgment that is wider than it should be shows up as a missing finding.
    const failsWith = (
      add: (app: cdk.App) => void,
      rule: string,
      findings: string[]
    ) => {
      const app = new cdk.App();
      buildFactory(app, { namespace, images: ["base"] });
      add(app);
      // CDK prints the report of a failed validation with console.error.
      const printed = jest.spyOn(console, "error").mockImplementation(() => {});

      try {
        expect(() => app.synth()).toThrow(rule);
      } finally {
        printed.mockRestore();
      }

      expect(validationFindings(app.outdir, "AwsSolutions").sort()).toEqual(
        [...findings].sort()
      );
    };

    test("a bucket without server access logs", () =>
      failsWith(
        (app) => {
          new s3.Bucket(
            stackNamed(app, "WarehouseStack"),
            "NonCompliantBucket",
            {
              enforceSSL: true,
            }
          );
        },
        "AwsSolutions-S1",
        ["AwsSolutions-S1: WarehouseStack/NonCompliantBucket/Resource"]
      ));

    // Rotation is off on the repository key on purpose, and only on that key.
    test("a key without rotation next to the repository key", () =>
      failsWith(
        (app) => {
          new kms.Key(stackNamed(app, "WarehouseStack"), "NonCompliantKey");
        },
        "AwsSolutions-KMS5",
        ["AwsSolutions-KMS5: WarehouseStack/NonCompliantKey/Resource"]
      ));

    // One managed policy is acknowledged in the warehouse stack, for the function
    // that CDK adds to configure the bucket notifications, not every one.
    test("another managed policy in the warehouse stack", () =>
      failsWith(
        (app) => {
          new iam.Role(stackNamed(app, "WarehouseStack"), "NonCompliantRole", {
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

    // The wildcards of the two roles of a pipeline stack are acknowledged, those
    // of anything else in the stack are not.
    test("a role with wildcard permissions in a pipeline stack", () =>
      failsWith(
        (app) => {
          new iam.Role(
            stackNamed(app, "Image-base-PipelineStack"),
            "NonCompliantRole",
            {
              assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
              inlinePolicies: {
                wildcard: new iam.PolicyDocument({
                  statements: [
                    new iam.PolicyStatement({
                      actions: ["s3:*"],
                      resources: ["*"],
                    }),
                  ],
                }),
              },
            }
          );
        },
        "AwsSolutions-IAM5",
        [
          "AwsSolutions-IAM5[Action::s3:*]: Image-base-PipelineStack/NonCompliantRole/Resource",
          "AwsSolutions-IAM5[Resource::*]: Image-base-PipelineStack/NonCompliantRole/Resource",
        ]
      ));
  });

  test("logs the requests of the buckets to the bucket that is named", () => {
    const app = new cdk.App();
    buildFactory(app, {
      namespace,
      images: ["base"],
      accessLogsBucketName: "my-access-logs",
    });

    const { directory } = app.synth();

    expect(validationFindings(directory)).toEqual([]);
    ["source", "artifact"].forEach((name) =>
      Template.fromStack(
        stackNamed(app, "WarehouseStack")
      ).hasResourceProperties("AWS::S3::Bucket", {
        LoggingConfiguration: {
          DestinationBucketName: "my-access-logs",
          LogFilePrefix: `${namespace}/${name}/`,
        },
      })
    );
  });

  test.each<[string, string | undefined]>([
    ["no bucket is named", undefined],
    ["the name is empty", ""],
  ])(
    "does not log the requests of the buckets when %s",
    (_, accessLogsBucketName) => {
      const app = new cdk.App();
      buildFactory(app, { namespace, accessLogsBucketName });

      Template.fromStack(
        stackNamed(app, "WarehouseStack")
      ).resourcePropertiesCountIs(
        "AWS::S3::Bucket",
        { LoggingConfiguration: Match.anyValue() },
        0
      );
    }
  );

  test("creates only the warehouse, with the features repository, without images and features", () => {
    const app = new cdk.App();
    buildFactory(app, { namespace });

    expect(app.node.children.filter(cdk.Stack.isStack)).toHaveLength(1);
    expect(repositoryNames(stackNamed(app, "WarehouseStack"))).toEqual([
      "devcontainers/features",
    ]);
  });

  test("throws error when namespace is not provided", () => {
    expect(() => buildFactory(new cdk.App(), { namespace: "" })).toThrow(
      "Namespace property is required"
    );
  });
});
