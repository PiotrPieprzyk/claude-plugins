---
name: login
description: Log the AWS CLI in to an IAM Identity Center (SSO) profile from ~/.aws/config, opening the login page in that Identity Center user's own browser profile so no portal sign-out is needed between users. Without a profile, lists SSO profiles and whether each is logged in. Use when the user asks to log in to AWS or switch AWS profile/user, or when an AWS CLI or SDK call fails because the SSO token is expired, missing or invalid (e.g. "Token has expired and refresh failed", "Error loading SSO Token", "The SSO session associated with this profile has expired").
argument-hint: "[profile] [--force]"
---

# AWS login

Run the bundled script with the arguments (`$ARGUMENTS`). Use a Bash timeout of 300000 ms, because it waits until the user clicks **Allow** in the browser:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/aws-sso.mjs" login $ARGUMENTS
```

- No profile given: the script prints a status table (profile, sso-session, account, role, token, browser profile). Show it and ask which profile to log in to, unless the conversation makes it obvious.
- When you call this skill yourself after an AWS command failed on an expired token, pass the profile that command used (`--profile`, or `AWS_PROFILE`). Then rerun the failed command.
- Don't add `--force` unless the user asked to log in again or the identity printed is wrong.
- The first login for a user opens a new, empty browser profile where they sign in once (password and MFA). Later logins in that profile are a single **Allow** click.

Report the result in one or two lines: the identity ARN and when the token expires, or the error. If the login timed out, say the user didn't finish in the browser and offer to run it again.
