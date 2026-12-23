# Agent Note: GitHub worktrees and publication in the Web app

Status: implemented

English | [中文](2026-12-23-github-worktrees.zh.md)

## Problem

An issue, diff or CI failure contains untrusted text. Opening it should leave review and publication under the owner's control. Two tasks on different branches must be able to change files independently.

## Decision

The [Web bundle](../../../../packages/bundle/web-app/README.md) accepts owner requests for GitHub.com repository identifiers. The Host resolves the destination, supplies credentials for the request and registers each new Git worktree as a workspace. The client can initialize an unsent draft with issue or CI context. Reading a repository grants no permission to send a message or publish code.

## Alternatives considered

**Switch branches in the current workspace.** A running task could observe another task's edits. Worktrees separate files and share Git objects.

**Publish the current branch by name.** The branch can change during review. The Host pushes an explicit commit and checks both remote tips again before asking GitHub to open a pull request.

## Consequences

Worktrees need Git, disk space and a trusted Host. They isolate edits but share repository configuration and are not a sandbox. The owner manages commits and cleanup. A remote branch can still move between checking and creating a pull request. Review the final diff on GitHub. Offline tests exercise isolation, stale revisions, denied writes and partial API permissions.
