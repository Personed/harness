# Agent Note: SubQ chat catalog and reasoning replay

Status: implemented

English | [中文](2026-12-22-subq-chat-catalog.zh.md)

## Problem

The installed pi-ai catalog already supplies NVIDIA NIM as `nvidia`. SubQ Savant also speaks Chat Completions, but a manual gateway cannot tell the streaming adapter that the [reasoning field](https://docs.subq.ai/endpoints/chat-completions-api) carries encrypted data needed on the next turn. Displaying that value would fill the transcript with unreadable text.

## Decision

The [pi-ai adapter](../../../../packages/llm/llm-pi-ai/README.md) shares one provider list between runtime selection and authentication metadata generation. It keeps the NVIDIA route and adds SubQ only when pi-ai supplies no provider with that id. Listing the catalog contacts neither service. A configured route sends model requests, including conversation history, attached images and tool data, to NVIDIA or SubQ when selected, or to the configured replacement endpoint.

For Savant, the adapter suppresses reasoning text throughout streaming and saves the opaque string in the existing redacted replay block. A matching model can receive it on later turns. Other models receive the visible answer without the token.

## Alternatives considered

**Treat every route named subq as a catalog route.** Existing manual deployments could then inherit the SubQ service credential at a different endpoint. A route with both an explicit protocol and a different endpoint retains its manual configuration.

**Discard encrypted reasoning.** This would keep transcripts readable but lose the continuity the provider supports across tool calls and later turns.

## Consequences

Savant model ids and limits require maintenance until pi-ai provides them. Loopback tests check credential selection, endpoint isolation, streaming, and model changes without sending user data to either service.
