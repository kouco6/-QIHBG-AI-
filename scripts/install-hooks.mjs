#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { resolve } from "node:path";

const cwd = resolve(import.meta.dirname, "..");
const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
accessSync(resolve(cwd, ".githooks/pre-commit"), constants.X_OK);
if (git("rev-parse", "--show-toplevel") !== cwd) throw Error("请从当前 Git 工作树安装。");

// --worktree can silently act like --local in a single worktree. Enable isolation first.
// Repositories using explicit worktree or bare settings need a separate migration.
const settings = git("config", "--local", "--name-only", "--list").split("\n");
if (!settings.includes("extensions.worktreeconfig") ||
    git("config", "--local", "--bool", "extensions.worktreeConfig") !== "true") {
  if (settings.includes("core.worktree") || git("rev-parse", "--is-bare-repository") === "true") {
    throw Error("请先核对共享 core.worktree / core.bare 设置，再启用工作树配置。");
  }
  git("config", "--local", "extensions.worktreeConfig", "true");
}
git("config", "--worktree", "core.hooksPath", ".githooks");
if (git("config", "--get", "core.hooksPath") !== ".githooks") throw Error("钩子路径未生效。");
console.log("仅当前工作树启用 .githooks/pre-commit", cwd);
