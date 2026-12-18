#!/usr/bin/env node
// aws-login [profile] [--force]: without a profile, lists SSO profiles and their login state.
import { main } from '../scripts/aws-sso.mjs';

await main(['login', ...process.argv.slice(2)]);
