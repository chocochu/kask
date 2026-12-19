#!/usr/bin/env node
import { createApp, executeKask } from "./app";

await executeKask(createApp());
