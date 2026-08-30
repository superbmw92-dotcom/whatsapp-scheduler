# WA Scheduler — 安装指南（朋友版）

这套说明假设你是 Windows 用户、用 Edge 浏览器、**完全没接触过开发者工具**。
一步一步来，每步做完再看下一步。

---

## 第 1 步：解压文件

把收到的 `whatsapp-scheduler.zip` 解压到任意位置。**建议**放到 `D:\wa-scheduler\`
或 `E:\wa-scheduler\` 这种根目录下、路径里**没有中文**的地方。

> ⚠️ **不要放进** "下载"、"桌面"、"我的文档" 这种 Windows 受保护文件夹。
> ⚠️ **记住这个路径**——以后不要移动、不要改名、不要删除这个文件夹。
> ⚠️ 解压后会看到一个文件夹结构像这样：
> ```
> wa-scheduler/
> ├── README.md
> ├── .gitignore
> ├── dev-tools/
> └── spike-extension/    ← 后面要加载的就是这个文件夹
>     ├── manifest.json
>     ├── popup.html
>     └── ...
> ```

---

## 第 2 步：打开 Edge 扩展页面

1. 打开 Edge 浏览器
2. 地址栏（最上面那个长条）输入：`edge://extensions`
3. 回车

会看到一个扩展列表页面。

---

## 第 3 步：打开「开发者模式」

页面**最下面**有个开关，写着 "**Developer mode**"（开发者模式）。

把那个开关**打开**（变蓝）。

打开后页面顶部会出现 "**Load unpacked**"、"**Pack**"、"**Update**" 三个按钮。

---

## 第 4 步：加载扩展

1. 点 "**Load unpacked**" 按钮
2. 弹出一个文件夹选择窗口
3. 找到你在第 1 步解压的 `wa-scheduler\` 文件夹
4. **点进去**，**选中 `spike-extension` 这个子文件夹**（不是外层）
   - 路径应该像 `D:\wa-scheduler\spike-extension` —— 选的是这一层
   - 选好后会看到 `manifest.json` 这种文件
5. 点 "**选择文件夹**" / "**Select Folder**"

---

## 第 5 步：确认加载成功

页面会多出来一张卡片：

- 名字：**WA Scheduler**
- 版本：**0.6.3**
- 启用开关应该是**蓝色（开启）**

如果出现红色错误提示 → **回到第 4 步重来**，确认选的是 `spike-extension` 子文件夹。

---

## 第 6 步：打开 WhatsApp Web

1. 新开一个标签页
2. 地址栏输入：`https://web.whatsapp.com`
3. 用你的手机扫码登录（跟平时一样）

> ⚠️ **不能在 Edge 的「已安装的应用」PWA 窗口里打开 WhatsApp Web**——那样扩展进不去。
> 必须是**普通的网页标签页**。

---

## 第 7 步：找到扩展图标

Edge 工具栏右上角应该有一个**时钟形状的小图标**（"WA Scheduler"）。

如果没看到：
1. 点工具栏右边的**拼图图标**（🧩）
2. 在弹出的扩展列表里找到 "WA Scheduler"
3. 点旁边的**图钉图标**📌把它固定到工具栏

---

## ✅ 完了！可以开始用了

点那个时钟图标 → 弹出窗口 → 输入消息 + 时间 → 点 "Schedule"。

---

## 出问题了怎么办

| 现象 | 解决 |
|---|---|
| Edge 工具栏没有图标 | 按第 7 步的"🧩 → 找到 → 📌"做 |
| 浮动按钮（聊天窗口里那个绿色日历）变红 | **F5 刷新** WhatsApp Web 那个标签页——90% 的情况能修 |
| 浮动按钮变黄 | 同上，刷新。如果一直黄 → 联系 BW |
| 想取消一个排好的消息 | 打开扩展 → 找到那个 job → 点 Cancel |
| 改主意了想改消息内容或时间 | 找到 pending job → 点 Edit → 改 → Update |
| 扩展完全没反应 | F5 刷新 WhatsApp Web；还不行就 `edge://extensions` → 找到 WA Scheduler → 点刷新按钮🔄 |

---

## ⚠️ 重要警告

1. **不要卸载这个扩展**——卸载会**丢失所有排程**，且没法恢复。
2. **不要移动 `spike-extension` 文件夹**——扩展依赖那个**精确路径**，移了就失效。
3. **不要改 Edge 的 `extension://` 任何设置**——除非你确定你在做什么。
4. **如果 Edge 提示更新扩展** —— 直接点更新，安全。**但先看看这个版本跟 BW 那边的版本是不是一致**。

---

## 升级到新版本（以后 BW 发了新版本）

1. 备份：把现在的 `whatsapp-scheduler\` 文件夹整个**复制一份**到别的地方（万一新版本有 bug 你能回滚）
2. 解压新的 zip **覆盖**旧文件夹
3. 去 `edge://extensions` → 找到 WA Scheduler → 点那个**圆形刷新按钮**🔄
4. 完了。排程数据不丢。

---

## 我装了能用，但不知道在干嘛

打开 https://github.com/superbmw92-dotcom/whatsapp-scheduler 仓库 → 点 README.md
→ 看 "Features"、"Usage"、"Toolbar popup"、"Floating button" 这几节。有截图更好理解。

---

## 真的出问题了我解决不了

把以下信息发给 BW：

1. Edge 版本（点 Edge 右上角 ⋯ → 帮助和反馈 → 关于 Microsoft Edge）
2. 错误描述 + 出现时间
3. `edge://extensions` 里 WA Scheduler 卡片上的**红色错误文本**（如果有）
4. WhatsApp Web 里按 F12 → Console 标签 → 截图**红色报错**（如果有）

---

**最后：祝使用愉快。这是你朋友给你做的工具，有 bug 是正常的，F5 大法好。**
