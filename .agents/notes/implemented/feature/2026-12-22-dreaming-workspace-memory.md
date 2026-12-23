# Agent Note: Authorizing workspace memory in Dreaming

Status: implemented

English | [中文](2026-12-22-dreaming-workspace-memory.zh.md)

## Problem

A model authorized to answer one chat could otherwise receive messages from unrelated conversations during a scheduled review. An incorrect inference could then affect every future turn. The owner needs control over both transfers.

## Decision

The [Web bundle](../../../../packages/bundle/web-app/README.md) keeps Dreaming off per workspace until the owner chooses provider and model pairs. Analysis has no live Session or tools. It sends numbered excerpts and maps evidence to Session identifiers on the Host. Recall requires separate consent and manual approval. A proposed replacement cannot displace an approved fact before review.

## Alternatives considered

**Follow the current chat model.** Changing a chat route would silently change the recipient of older conversations. A saved list keeps retries inside the same authorization boundary.

**Write summaries into project files.** Version control and other tools could copy sensitive notes. The Host storage domain keeps the review trail and token reservations outside the checkout.

## Consequences

The Host must stay online for scheduling. Missing usage leaves a reservation charged until the next UTC day. Ordinary chat history retains recalled text even if the owner later deletes a fact. Tests cover workspace changes, recovery, source validation and review without contacting providers.
