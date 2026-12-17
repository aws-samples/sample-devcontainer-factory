#!/usr/bin/env node
/**
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: MIT-0
 *
 * Creates devcontainer image or feature pipeline(s).
 *
 * Usage:
 *  npx cdk deploy --context images=node,python --context features=aws-cli --all
 */

import "source-map-support/register";
import * as cdk from "aws-cdk-lib";
import { buildFactory } from "../lib/factory";

/**
 * Split a comma-separated context value into a list of names, without the
 * blanks.
 */
const parseList = (value?: string): string[] =>
  (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

const app = new cdk.App();

buildFactory(app, {
  namespace: app.node.tryGetContext("namespace"),
  images: parseList(app.node.tryGetContext("images")),
  features: parseList(app.node.tryGetContext("features")),
  accessLogsBucketName: app.node.tryGetContext("accessLogsBucketName"),
});
