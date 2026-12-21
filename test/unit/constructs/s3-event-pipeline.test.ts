import * as cdk from "aws-cdk-lib";
import * as codebuild from "aws-cdk-lib/aws-codebuild";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Template } from "aws-cdk-lib/assertions";
import { S3EventPipeline } from "../../../lib/constructs/s3-event-pipeline";

// The constructs are portable: each has a test with only its required props.
describe("S3EventPipeline", () => {
  test("creates what it needs from the source bucket alone, and enables the events of the bucket", () => {
    const stack = new cdk.Stack();
    const pipeline = new S3EventPipeline(stack, "Pipeline", {
      bucket: new s3.Bucket(stack, "Source"),
    });
    // A pipeline needs a stage after the source.
    pipeline.addStageActions("Build", [
      {
        actionName: "Build",
        project: new codebuild.PipelineProject(stack, "Project"),
      },
    ]);

    const template = Template.fromStack(stack);
    template.resourceCountIs("AWS::CodePipeline::Pipeline", 1);
    // The source bucket and the artifact bucket that the pipeline creates.
    template.resourceCountIs("AWS::S3::Bucket", 2);
    template.hasResourceProperties("AWS::Events::Rule", {
      EventPattern: { detail: { object: { key: ["source.zip"] } } },
    });
    template.hasResourceProperties("Custom::S3BucketNotifications", {
      NotificationConfiguration: { EventBridgeConfiguration: {} },
    });
  });
});
