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
      LifecycleConfiguration: {
        Rules: [
          {
            ExpirationInDays: 7,
            Id: "DeleteOldFiles",
            Status: "Enabled",
            AbortIncompleteMultipartUpload: {
              DaysAfterInitiation: 1,
            },
          },
        ],
      },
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

  test("outputs required resources", () => {
    const template = Template.fromStack(createTestStack());
    template.hasOutput("SourceBucketName", {});
  });

  test("creates repository with correct configuration", () => {
    const stack = createTestStack();
    stack.createRepository("TestRepo", "test-repo");

    const template = Template.fromStack(stack);
    template.hasResourceProperties("AWS::ECR::Repository", {
      RepositoryName: "devcontainers/test-container/test-repo",
      ImageScanningConfiguration: {
        ScanOnPush: true,
      },
      EncryptionConfiguration: {
        EncryptionType: "KMS",
      },
      LifecyclePolicy: {
        LifecyclePolicyText: Match.anyValue(),
      },
    });
  });
});
