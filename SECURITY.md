# Security

Please report a vulnerability privately: open the **Security** tab of this repository and choose **Report a
vulnerability**. Do not open a public issue for it.

Ctrl+Why reads git history and GitHub with your own token, keeps what it reads in `~/.ctrlwhy`, and sends nothing
anywhere else. Anything that breaks one of those is a vulnerability. So is a way for a repository's contents to run
code, or for another site to reach the local app (`ctrlwhy ui`).

Fixes go into the latest version.
