#!/usr/bin/env bun
import { createApp, executeKask } from "./app";

await executeKask(createApp());
