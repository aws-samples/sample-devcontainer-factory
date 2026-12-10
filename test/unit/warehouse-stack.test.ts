import * as cdk from "aws-cdk-lib";
import { Template, Match } from "aws-cdk-lib/assertions";
import { WarehouseStack, WarehouseStackProps } from "../../lib/warehouse-stack";

describe("WarehouseStack", () => {
  const createTestStack = (
    namespace = "devcontainers/test-container",
    props: Partial<WarehouseStackProps> = {}
  ) => {
    const app = new cdk.App();

    return new WarehouseStack(app, "TestWarehouseStack", {
      namespace,
      ...props,
    });
  };

  test("throws error when namespace is not provided", () => {
    expect(() => createTestStack("")).toThrow("Namespace property is required");
  });

  test("creates S3 bucket with correct configuration", () => {
    const template = Template.fromStack(createTestStack());
    template.hasResourceProperties("AWS::S3::Bucket", {
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [
          {
            ServerSideEncryptionByDefault: {
              SSEAlgorithm: "aws:kms",
            },
          },
        ],
      },
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      VersioningConfiguration: {
        Status: "Enabled",
      },
    });
  });

  describe("lifecycle rules", () => {
    const rulesOf = (template: Template, id: string) => {
      const [bucket] = Object.entries(template.findResources("AWS::S3::Bucket"))
        .filter(([logicalId]) =>
          new RegExp(`^${id}[0-9A-F]{8}$`).test(logicalId)
        )
        .map(([, resource]) => resource);

      return bucket.Properties.LifecycleConfiguration.Rules;
    };

    const sourceRules = (days: number) => [
      {
        Id: "DeleteOldVersions",
        Status: "Enabled",
        NoncurrentVersionExpiration: { NoncurrentDays: days },
        ExpiredObjectDeleteMarker: true,
        AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 },
      },
    ];

    const artifactRules = (days: number) => [
      {
        Id: "DeleteOldFiles",
        Status: "Enabled",
        ExpirationInDays: days,
        AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 },
      },
      {
        Id: "DeleteOldVersions",
        Status: "Enabled",
        NoncurrentVersionExpiration: { NoncurrentDays: 1 },
        ExpiredObjectDeleteMarker: true,
      },
    ];

    test("keeps the newest source file and removes the versions it replaced", () => {
      const template = Template.fromStack(createTestStack());

      expect(rulesOf(template, "SourceBucket")).toEqual(sourceRules(7));
    });

    test("expires the artifacts and removes their versions and delete markers", () => {
      const template = Template.fromStack(createTestStack());

      expect(rulesOf(template, "ArtifactBucket")).toEqual(artifactRules(7));
    });

    test("uses the expiration property for the replaced source versions and the artifacts", () => {
      const template = Template.fromStack(
        createTestStack(undefined, { expiration: cdk.Duration.days(3) })
      );

      expect(rulesOf(template, "SourceBucket")).toEqual(sourceRules(3));
      expect(rulesOf(template, "ArtifactBucket")).toEqual(artifactRules(3));
    });
  });

  describe("access logs", () => {
    const loggingServiceStatement = Match.objectLike({
      Principal: { Service: "logging.s3.amazonaws.com" },
    });
    const noLoggingServiceStatement = (template: Template) =>
      template.resourcePropertiesCountIs(
        "AWS::S3::BucketPolicy",
        {
          PolicyDocument: {
            Statement: Match.arrayWith([loggingServiceStatement]),
          },
        },
        0
      );

    test.each([
      ["no bucket is named", {}],
      ["the name is empty", { accessLogsBucketName: "" }],
    ])("does not log the requests of the buckets when %s", (_, props) => {
      const template = Template.fromStack(createTestStack(undefined, props));

      template.resourcePropertiesCountIs(
        "AWS::S3::Bucket",
        { LoggingConfiguration: Match.anyValue() },
        0
      );
      noLoggingServiceStatement(template);
    });

    test("logs the requests of the buckets to the bucket that is named", () => {
      const template = Template.fromStack(
        createTestStack(undefined, { accessLogsBucketName: "my-access-logs" })
      );

      ["source", "artifact"].forEach((name) =>
        template.hasResourceProperties("AWS::S3::Bucket", {
          LoggingConfiguration: {
            DestinationBucketName: "my-access-logs",
            LogFilePrefix: `devcontainers/test-container/${name}/`,
          },
        })
      );
      template.resourceCountIs("AWS::S3::Bucket", 2);
      noLoggingServiceStatement(template);
    });
  });

  describe("termination protection", () => {
    test("is on by default", () => {
      expect(createTestStack().terminationProtection).toBe(true);
    });

    test("stays on when the property is undefined", () => {
      const stack = createTestStack(undefined, {
        terminationProtection: undefined,
      });

      expect(stack.terminationProtection).toBe(true);
    });

    test("can be turned off", () => {
      const stack = createTestStack(undefined, {
        terminationProtection: false,
      });

      expect(stack.terminationProtection).toBe(false);
    });
  });

  test("outputs required resources", () => {
    const template = Template.fromStack(createTestStack());
    template.hasOutput("SourceBucketName", {});
  });

  describe("repositories", () => {
    const repositoryProperties = {
      RepositoryName: "devcontainers/test-container/test-repo",
      ImageScanningConfiguration: {
        ScanOnPush: true,
      },
      EncryptionConfiguration: {
        EncryptionType: "KMS",
      },
    };

    test("creates image repository with correct configuration", () => {
      const stack = createTestStack();
      stack.createImageRepository("TestRepo", "test-repo");

      const template = Template.fromStack(stack);
      template.hasResourceProperties("AWS::ECR::Repository", {
        ...repositoryProperties,
        LifecyclePolicy: {
          LifecyclePolicyText: Match.anyValue(),
        },
      });
    });

    test("creates feature repository that expires only untagged images", () => {
      const stack = createTestStack();
      stack.createFeatureRepository("TestRepo", "test-repo");

      const template = Template.fromStack(stack);
      template.hasResourceProperties("AWS::ECR::Repository", {
        ...repositoryProperties,
        LifecyclePolicy: {
          LifecyclePolicyText: Match.serializedJson(
            Match.objectEquals({
              rules: [
                {
                  rulePriority: 1,
                  description: "Expire untagged images",
                  selection: {
                    tagStatus: "untagged",
                    countType: "sinceImagePushed",
                    countNumber: 30,
                    countUnit: "days",
                  },
                  action: { type: "expire" },
                },
              ],
            })
          ),
        },
      });
    });

    test("makes image tags immutable, except latest and the dev tags", () => {
      const stack = createTestStack();
      stack.createImageRepository("TestRepo", "test-repo");

      const template = Template.fromStack(stack);
      template.hasResourceProperties("AWS::ECR::Repository", {
        ImageTagMutability: "IMMUTABLE_WITH_EXCLUSION",
        ImageTagMutabilityExclusionFilters: Match.arrayEquals([
          {
            ImageTagMutabilityExclusionFilterType: "WILDCARD",
            ImageTagMutabilityExclusionFilterValue: "latest",
          },
          {
            ImageTagMutabilityExclusionFilterType: "WILDCARD",
            ImageTagMutabilityExclusionFilterValue: "dev-*",
          },
        ]),
      });
    });

    test("keeps feature tags mutable", () => {
      const stack = createTestStack();
      stack.createFeatureRepository("TestRepo", "test-repo");

      const template = Template.fromStack(stack);
      template.hasResourceProperties("AWS::ECR::Repository", {
        ImageTagMutability: "MUTABLE",
        ImageTagMutabilityExclusionFilters: Match.absent(),
      });
    });
  });
});
