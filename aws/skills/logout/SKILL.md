---
name: logout
description: Log the AWS CLI out of an IAM Identity Center (SSO) profile, or out of all of them, and optionally wipe the Identity Center user's browser profile created by /aws:login.
argument-hint: "<profile> | --all [--wipe-browser]"
disable-model-invocation: true
---

# AWS logout

Run the bundled script with the arguments (`$ARGUMENTS`):

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/aws-sso.mjs" logout $ARGUMENTS
```

- `<profile>` deletes the cached SSO token of that profile's sso-session. Every profile that shares the session is logged out too.
- `--all` runs `aws sso logout`, which also clears the role credentials the CLI cached.
- `--wipe-browser` also deletes the browser profile, so the AWS portal forgets that user. If it fails because the browser window is still open, ask the user to close it and run it again.
- No arguments: the script prints the status table. Show it and ask which profile to log out.

Report the result in one or two lines, including the script's warning about role credentials still being cached, if it printed one.
