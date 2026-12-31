# 技术设计：sandbox

> - 状态：实现中（M1 路径边界、M2 子进程执行已实现，M5 可选强隔离待实现）
> - 代码位置：`src/sandbox/`
> - 上级文档：[架构设计](../architecture.md) · [需求文档](../requirements.md)

## 1. 职责范围

工作区路径边界校验、子进程执行与清理、执行期环境与输出安全。工具权限等级和审批判定见 [core.md](./core.md)。

## 当前实现（M1）

- `src/sandbox/index.ts` 提供 `resolveWorkspacePath(workspaceRoot, inputPath)` 与 `isPathInside(root, target)`。
- 路径先 `resolve` 再做词法边界检查，随后对存在目标做 `realpath` 二次检查，拦截 `..`、工作区外绝对路径与符号链接逃逸；拒绝设备前缀（`\\?\`、`\\.\`、`//?/`、`//./`）与 NUL 字符。
- 路径错误抛出 `PathAccessError`（`code = 'PATH_OUTSIDE_WORKSPACE'` 或 `PATH_INVALID`），工具层转为结构化错误结果。
- `read_file`、`glob`、`grep` 已接入该边界；子进程执行器在 M2 实现（见下），强隔离待 M5。

### 当前实现（M2）

- `resolveWorkspaceWritePath` 对尚未存在的目标向上查找最近已存在的祖先并做 `realpath` 边界校验，拦截通过不存在路径或符号链接父目录写到 workspace 外；`write_file` 使用该函数。
- `run_shell` 以工作区根目录为 cwd，仅传递最小环境变量白名单；默认 30s 超时，超时或 `AbortSignal` 时终止整个进程树并返回 `TOOL_TIMEOUT` / `TOOL_CANCELLED`。
- 路径测试覆盖 `..`、工作区外绝对路径、设备前缀与 Windows 盘符路径；强隔离仍为 M5 演进项。

## 2. 路径与执行安全

- 所有路径规范化（resolve + realpath）后校验必须位于 `workspaceRoot` 内，拒绝 `..`、符号链接逃逸和 UNC/设备路径风险。
- 对 Windows 路径大小写不敏感、盘符、`\?\` 前缀做专门测试。
- Shell 执行记录 cwd、命令行、退出码、耗时；超时/取消时终止整个子进程树，避免孤儿进程。
- 环境变量传递采用最小集合，默认不把宿主凭据注入子进程；输出做密钥模式脱敏。
- **强隔离是后续演进**：MVP 的本地进程与路径校验不能防御所有恶意命令；如需执行不受信任代码，升级到 WSL2/Docker/Windows Job Object/AppContainer 等隔离方案，并明确告知用户当前权限等级。
