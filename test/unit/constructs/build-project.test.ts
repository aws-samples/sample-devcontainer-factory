import * as cdk from "aws-cdk-lib";
import * as codebuild from "aws-cdk-lib/aws-codebuild";
import { Match, Template } from "aws-cdk-lib/assertions";
import { BuildProject } from "../../../lib/constructs/build-project";

// The constructs are portable: each has a test with only its required props.
describe("BuildProject", () => {
  test("creates the project and its role without any props", () => {
    const stack = new cdk.Stack();

    new BuildProject(stack, "Project", {});

    const template = Template.fromStack(stack);
    template.resourceCountIs("AWS::CodeBuild::Project", 1);
    template.resourceCountIs("AWS::IAM::Role", 1);
  });

  test("runs the buildspec of the caller", () => {
    const stack = new cdk.Stack();
    const buildSpec = {
      version: "0.2",
      phases: { build: { commands: ["true"] } },
    };

    new BuildProject(stack, "Project", {
      buildSpec: codebuild.BuildSpec.fromObject(buildSpec),
    });

    Template.fromStack(stack).hasResourceProperties("AWS::CodeBuild::Project", {
      Source: { BuildSpec: Match.serializedJson(buildSpec) },
    });
  });
});
