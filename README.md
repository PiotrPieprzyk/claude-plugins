# claude-plugins

Personal [Claude Code](https://claude.com/claude-code) plugin marketplace.

| Plugin | Skills | What for |
|---|---|---|
| `api` | `/api:story`, `/api:test`, `/api:dev` | API story specs and black-box API story tests, grouped by domain under `docs/stories/`, and the backend code style (entities, value objects, repositories, persistence mappers) that implements them |
| `ui` | `/ui:story`, `/ui:test`, `/ui:app` | UI story specs, UI story integration tests and story-driven component structure |
| `design` | `/design:handoff` | Design handoff folder (common tokens in HANDOFF.md, a DESCRIPTION.md and `.dc.html` mockups per deliverable) for Claude Code to build from |
| `aws` | `/aws:login`, `/aws:logout` | AWS Identity Center login per CLI profile, each Identity Center user in its own isolated Chrome (or Edge) profile, so switching users needs no portal sign-out |

## Install

```
/plugin marketplace add PiotrPieprzyk/claude-plugins
/plugin install api@piotr-plugins
/plugin install ui@piotr-plugins
/plugin install design@piotr-plugins
/plugin install aws@piotr-plugins
```

Pull new versions with `/plugin marketplace update piotr-plugins`.

To make a project prompt its contributors to install them, add to its `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "piotr-plugins": { "source": { "source": "github", "repo": "PiotrPieprzyk/claude-plugins" } }
  },
  "enabledPlugins": { "api@piotr-plugins": true, "ui@piotr-plugins": true, "design@piotr-plugins": true }
}
```

## AWS login from the terminal

The `aws` plugin's script also works without Claude, which is the fastest way to switch users. It needs Node 20+ and AWS CLI v2:

```
cd aws
npm link
```

```
aws-login                      # list SSO profiles and whether each is logged in
aws-login simple-shop          # log in (skipped if the token is still valid; --force to redo)
aws-logout simple-shop         # drop that profile's SSO token (--wipe-browser: forget the user in the browser too)
aws-logout --all               # aws sso logout
```

Each Identity Center user (`sso-session` in `~/.aws/config`) gets its own browser profile in `~/.aws/browser-profiles/<sso-session>`. The first login there asks for the password and MFA once; after that it's one **Allow** click. Set `AWS_LOGIN_BROWSER` to a browser executable to use something other than Chrome (falls back to Edge).

## Developing

Load a plugin straight from disk while editing it: `claude --plugin-dir ./api`.
Validate before pushing: `claude plugin validate .`.
