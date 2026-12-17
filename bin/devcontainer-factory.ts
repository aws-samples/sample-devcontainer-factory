/**
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: MIT-0
 *
 * Creates devcontainer image or feature pipeline(s).
 *
 * Usage:
 *  npx cdk deploy --context images=node,python --context features=aws-cli --all
 */

import * as cdk from "aws-cdk-lib";
import { buildFactory, parseList } from "../lib/factory";

const app = new cdk.App();

buildFactory(app, {
  namespace: app.node.tryGetContext("namespace"),
  images: parseList(app.node.tryGetContext("images")),
  features: parseList(app.node.tryGetContext("features")),
  accessLogsBucketName: app.node.tryGetContext("accessLogsBucketName"),
});
