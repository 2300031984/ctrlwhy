<p align="center"><img src="https://ctrlwhy.web.app/img/mark.png" width="84" alt=""></p>
<h1 align="center">Ctrl+Why</h1>
<p align="center"><b>Ctrl+Z 撤销，Ctrl+Y 重做，Ctrl+Why 告诉你为什么。</b></p>
<p align="center"><a href="README.md">English</a> · 简体中文</p>

每个代码库里都有一行看起来不对、其实有原因的代码。有人删掉它，或者 AI 助手顺手“清理”掉它，老 bug 就回来了。

Ctrl+Why 读你的 git 历史和 PR（支持 GitHub 和 GitLab），告诉你一行代码背后的决定：为什么这么写，当时否决了什么，是谁定的，全部引用原话。提交之前，如果你的改动推翻了以前的决定，它会提醒你。

在本地运行。不用注册，不用 API key，不收集数据，不用 AI 模型。

## 先试试，不用安装

在 GitHub 上打开任意一行代码的链接，把网址里的 `github.com` 换成 `ctrlwhy.web.app`：

[![requests 库里有一行只写了 r.content，换个网址就能看到它为什么在那里](https://ctrlwhy.web.app/img/try.gif)](https://ctrlwhy.web.app/psf/requests/blob/main/src/requests/auth.py#L300)

也可以把链接粘贴到 [ctrlwhy.web.app/try](https://ctrlwhy.web.app/try)。它在你的浏览器里运行，直接读 GitHub。

## 在自己的仓库里用

**VS Code：** 安装 [Ctrl+Why](https://marketplace.visualstudio.com/items?itemName=AvethAI.aveth-code)，打开一个 git 仓库，在任意一行按 `Ctrl+Alt+W`。

**命令行：** 需要 Node.js 18 以上。

```bash
npm install -g ctrlwhy

cd your-repo
ctrlwhy why src/db.ts:4                # 这行代码为什么在这里
ctrlwhy search "why did we drop redis" # 在历史里找答案
ctrlwhy check                          # 我的改动有没有推翻以前的决定
```

大部分原因写在 PR 里。用 GitHub 时，设置 `GITHUB_TOKEN` 或运行 `gh auth login`。用 GitLab 时，设置 `GITLAB_TOKEN`，自己的服务器再加上 `GITLAB_HOST`。然后运行 `ctrlwhy sync --github`。

**编程助手：** `ctrlwhy connect cursor`，也支持 codex、windsurf、vscode（Copilot）和 agents（AGENTS.md）。助手改文件之前会先问为什么，提交之前会检查自己的改动。

**PR 检查、Node API 和全部命令：** 见[英文说明](README.md)。

![以前特意删掉的代码又回来了，Ctrl+Why 标出那一行，并写出当时的原因](https://ctrlwhy.web.app/img/check-before-commit.jpg)

## 它是怎么做到的

1. 用 `git blame` 找到这行代码背后的提交，跳过只改格式或只移动代码的提交。
2. 读提交说明、PR、评审和关联的 issue，找出说明原因、否决方案或对以后改动提出要求的句子。这里只做文本解析，不用语言模型。
3. 句子原样保留，并附上出处链接。没有人写过原因时，它会直接说没有，不会编一个。
4. `check` 会把你的改动和以前特意删掉的东西对比。

所以它的效果取决于你们的历史。如果每次提交都只写“fix”，能找到的就不多。

目前能识别用英文和西班牙文写的原因，中文还不行。想帮忙的话，请看 [#18](https://github.com/DhanushKenkiri/ctrlwhy/issues/18)。

## 参与

欢迎提 issue 和 PR，用中文也可以。最有用的反馈是：某个公开仓库里的一行代码，Ctrl+Why 没找到原因，或者找错了。

如果它帮你留住了一行不该删的代码，点个 star，让下一个人也能找到它。

[MIT](LICENSE)
