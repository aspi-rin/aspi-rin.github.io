---
lang: en
slug: system-one-models
title: 'System One Models: Fast and Slow'
date: 2026-11-28
description: "An overview of fast, single-forward-pass System One decision models (Jev, Clef, etc.) and extraction models (Clairic), and how they compose with System Two LLMs in production workflows."
categories: ['Machine Learning']
tags: ['LLM', 'System One', 'AI Architecture']
---

> *An extraction model predicts values, a decision model decides what to do with these values, and an LLM takes action with them. It is a perfect marriage between System One and System Two models.*

Not long ago, TypeSafe's System One model Jev drew wide attention. Known for its blazing-fast latency, it outputs strongly typed structured results with probability distributions to power rapid decision-making.

The term "System One" comes from Daniel Kahneman's book *Thinking, Fast and Slow*. In contrast to deliberative System Two models (traditional LLMs), System One models focus on being fast and precise: they are typically billed by input only and respond in under a second, whereas reasoning LLMs often take several seconds for comparable tasks.

Their low latency and low cost stem from architectural differences:

- **No autoregressive generation**: Unlike conventional LLMs, they do not generate tokens one by one autoregressively.
- **Single forward pass**: The input is processed in one single forward pass, routed through specialized output heads that directly emit structured mathematical results, which regular code then wraps into JSON or other target formats.

## System One Decision Models: Just Hype?

A decision model takes an input state along with a list of questions and quickly picks among predefined options with probability distributions. Decision models like Jev are essentially general-purpose text classifiers. Their real appeal is working out of the box without preparing large task-specific training datasets, while beating traditional LLMs on speed and cost by skipping chain-of-thought reasoning and text generation.

However, [as Alex Ewerlöf unpacked in his evaluation](https://blog.alexewerlof.com/p/rise-and-fall-of-jev-eval-hype-vs-llm), Jev's initial viral moment owed more to sharp narrative marketing than to a technological breakthrough:

- Projects such as Laya had already explored non-autoregressive decision models combined with reinforcement learning more than a year earlier.
- The claim of "zero hallucinations" is largely wordplay around constraining outputs to a fixed schema—syntactic validity does not guarantee logical correctness.

Marketing hype aside, from an engineering standpoint decision models do have genuine utility. With low hardware requirements, they can be deployed locally or at the edge and fine-tuned on domain data for substantial accuracy gains. Yet Jev chose a closed-source API model, locking out privacy-sensitive and enterprise workloads while stripping away the ability to fine-tune.

That explains why the Jev hype cooled within a little over a month. Demand for decision models continues to grow, but real-world adoption quickly shifted toward open-weight models like Clef, Laya, Kev, and Jeff, alongside offerings such as Google Gemini Decision 1, OpenAI Decisions, and Microsoft Decision 1.

## System One Extraction Models

In production, a huge share of structured-output requests sent to frontier LLMs revolve around similar factual questions: What is the invoice total? When was the order delivered? How many days late was it? What is the estimated repair cost? What does traffic look like over the next 24 hours? These questions don't have an enumerable set of fixed options, so a decision model can't answer them directly—yet they are the exact upstream inputs a decision model needs. System One extraction models exist to fill that gap.

[Clairic is the first System One extraction model](https://blog.cloudflare.com/clairic-extraction-model/), capable of extracting, computing, estimating, and even forecasting in a single forward pass across four result types:

- **Extracted**: Pulls spans such as names or order IDs straight from the source text, complete with character offsets and confidence scores.
- **Computed**: Extracts or derives numbers, dates, durations, and lists, supporting explicit arithmetic while strictly enforcing target types.
- **Estimated**: For values not stated verbatim but implied by context (such as estimated repair costs), returns a probability distribution, median, and 80% confidence interval within a specified range and precision.
- **Forecasted**: Performs multi-step time-series forecasting (such as next-24-hour traffic), outputting an estimate and an 80% confidence interval for each step (meaning the true value falls within that band with 80% probability).

![_Clairic unstructured text to typed JSON diagram](https://pic.aspi-rin.top/2026/11/6372400d0882101c936f77551e450052.jpg)

A call consists of an input `state` (text plus up to four optional images—[newer releases also support PDF input](https://blog.cloudflare.com/open-clairic)) and target `fields`, with optional per-field `instructions`. All fields are resolved in one forward pass, keeping both latency and cost low:

```js
const { answers } = await env.AI.run("@cf/cloudflare/clairic", {
  state: email,
  fields: {
    order_id: { type: "text", instructions: "Order number" },
    delivered_on: { type: "date", instructions: "Delivery date" },
    amount_paid: { type: "number", decimals: 2, unit: "USD", instructions: "Total paid including tax" },
    days_since_delivery: { type: "duration", unit: "days", integer: true, instructions: "Days from delivery to the date the customer wrote" },
    damage: { type: "list", items: "text", instructions: "Each kind of damage described" },
    tracking_number: { type: "text" },
  },
});
```

## Composing System One + System Two

Viewed by output shape, most AI workloads fall into three buckets, each matched to a distinct class of model:

- **Extraction models (e.g., Clairic)**: Produce concrete typed values—including estimated numbers with 80% confidence intervals—as well as names, dates, and lists pulled from raw input.
- **Decision models (e.g., Clef)**: Choose from a bounded set of options and return calibrated probabilities for each choice.
- **Large Language Models (LLMs)**: Handle open-ended text generation and complex multi-step execution.

Cloudflare illustrated how all three compose together in an automated customer support workflow:

```js
// Stage 1: System One Extraction Model (Clairic) | unstructured text -> structured facts
// Fast single-pass extraction, computation, and estimation into typed values, avoiding LLM parsing overhead
const facts = await env.AI.run("@cf/cloudflare/clairic", {
  state: email,
  fields: {
    customer_name: { type: "text" },
    amount_paid:   { type: "number", unit: "USD" },
    repair_cost:   { type: "estimate", unit: "USD" },
    // ...
  },
});

// Stage 2: System One Decision Model (Clef) | structured facts + policy -> bounded decision
// Decides over fixed options from clean extracted facts and policy rules rather than raw email text
const { choice } = await env.AI.run("@cf/cloudflare/clef", {
  state: buildPolicyContext(facts), // Combines order amount, estimated repair cost, and policy rules
  questions: {
    resolution: { type: "choice", criteria: { refund: "Full refund", repair: "Free repair" } },
  },
});

// Stage 3: System Two LLM | verified facts + fixed decision -> natural language reply
// Offloads reasoning and decision risk to System One so the LLM focuses strictly on open-ended writing
const { response } = await env.AI.run("@cf/zai-org/glm-5.3", {
  messages: [{
    role: "user",
    content: `Write a short, warm reply using only ${facts} and the decision ${choice}.`,
  }],
});
```
