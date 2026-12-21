# Agent Personalization Implementation Plan

**Goal:** Add server-persisted, built-in avatar and name personalization to both agent chat entry points.

**Architecture:** A validated profile module uses the existing drama preferences routes. A focused dialog owns drafts while PiChat owns the saved profile and shared avatar rendering.

**Tech Stack:** React, Base UI Dialog, Tailwind v4, existing Fastify preferences API, Vitest.

## Global Constraints

- No localStorage persistence for the profile.
- No schema or migration changes.
- Preserve existing chat session titles and behavior.

- [ ] Add failing profile persistence tests, then implement validated GET/PUT.
- [ ] Add failing dialog and PiChat integration tests, then implement components.
- [ ] Copy the supplied built-in SVG assets and add all locale strings.
- [ ] Run focused tests, type checking, and browser design verification.
