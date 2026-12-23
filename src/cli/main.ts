#!/usr/bin/env bun
import { SnoopCli } from "./SnoopCli";

process.exitCode = await new SnoopCli().run(process.argv.slice(2));
