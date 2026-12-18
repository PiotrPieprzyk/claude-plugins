#!/usr/bin/env node
// aws-logout <profile> [--wipe-browser] | aws-logout --all [--wipe-browser]
import { main } from '../scripts/aws-sso.mjs';

await main(['logout', ...process.argv.slice(2)]);
