#!/usr/bin/env node
import { createApp } from "./app";

const app = createApp();

await app.execute();
