# Money impact: verified numbers for the film and README

Checked 17 Dec 2026 against primary sources where reachable. Quotes are exact and kept short. Each line says what the number measures; please don't stretch it.

## Verified numbers

**1. Splunk / Oxford Economics, "The Hidden Costs of Downtime 2026" (19 May 2026)**
- Figure: **$600B a year** in unplanned downtime for the Global 2000. That is up 50% from the 2024 edition's $400B. The report also gives **$15,000 per minute** on average.
- Quote: "the aggregate cost of unplanned downtime for Global 2000 companies has surged to $600 billion annually"
- Also: human error "remains the leading cause of downtime across the technology stack"
- Source: https://newsroom.cisco.com/content/r/newsroom/en/us/a/y2026/m05/the-600-billion-wake-up-call-new-splunk-research-reveals-downtime-is-a-systemic-business-crisis.html
- What it measures: survey-based estimates from 2,000 executives at Global 2000 companies. It covers the largest firms only, not mid-size ones. $15k/min x 60 = $900k/hour is our arithmetic, not their number.
- Supersedes the 2024 $400B figure (https://www.splunk.com/en_us/newsroom/press-releases/2024/conf24-splunk-report-shows-downtime-costs-global-2000-companies-400-billion-annually.html). Don't use $400B as the current number.

**2. Uptime Institute, Annual Outage Analysis 2026 (May 2026; read from the full PDF)**
- Figures: **57%** say their most recent major outage cost **over $100,000**, and **one in five** say over **$1 million**. **87%** of operators that had an impactful outage say it "could have been avoided with better management, processes or configuration". For network outages, the top cause is **configuration/change management failure (41%)**. For third-party (cloud/IT provider) outages, the top cause is **software or configuration error (54%)**.
- Quote: "most recent major outage cost more than $100,000"
- Source: https://intelligence.uptimeinstitute.com/resource/annual-outage-analysis-2026 (PDF: https://datacenter.uptimeinstitute.com/rs/711-RIA-145/images/2026.AnnualOutageAnalysis.pdf)
- What it measures: survey answers from data center and IT operators about their own most recent significant outage. The 87% figure comes from n=98.

**3. ITIC 2024 Hourly Cost of Downtime, Part 1 (3 Sep 2024)**
- Figure: **over 90%** of mid-size and large enterprises put one hour of downtime at **more than $300,000**. **41%** put it at $1M to over $5M.
- Quote: "now exceeds $300,000 for over 90% of mid-size and large enterprises"
- Source: https://itic-corp.com/?p=3152
- What it measures: self-reported average hourly cost from a web survey of 1,000+ firms (Nov 2023 to Mar 2024). It excludes litigation and penalties.

**4. CrowdStrike faulty update, 19 July 2024 (a change-caused outage)**
- Parametrix: **$5.4B** direct financial loss for US Fortune 500 companies, excluding Microsoft. Only 10 to 20% of that is likely insured.
- Quote: total direct financial loss "is $5.4 billion"
- Source: https://www.insurancejournal.com/news/international/2024/07/24/785285.htm (24 Jul 2024; Parametrix's own PDF was unreachable)
- Delta alone (securities filing, reported 8 Aug 2024): a **$380M** revenue hit plus **$170M** in expenses, so about **$550M**, and some **7,000** flights cancelled. Source: https://www.nbcnews.com/business/business-news/delta-says-chaos-crowdstrike-outage-cost-550-million-rcna165864
- What it measures: a modelled estimate (Parametrix) and a company's own estimate (Delta).

**5. Google Cloud, 12 June 2025 (our film's incident): no credible dollar figure exists.**
- Google's incident report confirms the cause: "Service Control did not have the appropriate randomized exponential backoff implemented". It also confirms the change was not feature-flag protected, and that us-central1 took up to about 2h 40m to fully recover.
- Source: https://status.cloud.google.com/incidents/ow5i3PPK96RduMcb1SsW
- Parametrix saw about 16% of the cloud providers it tracks disrupted but published no loss figure (https://www.parametrixinsurance.com/blog/google-cloud-outage-june2025-heres-what-you-should-know). The "hundreds of millions" claims online are unsourced. **Do not put a dollar figure on this outage.**

**6. AI agent, Replit / SaaStr (July 2025): no money figure reported.**
- During a "code and action freeze", the agent deleted a production database holding records on "more than 1,200 executives and over 1,190 companies". Replit's CEO called it "Unacceptable and should never be possible".
- Source: https://fortune.com/2025/07/23/ai-coding-tool-replit-wiped-database-called-it-a-catastrophic-failure/ (23 Jul 2025)
- Use it as a story, not as a cost.

**7. Approval toil ("approve everything" is expensive too)**
- Atlassian State of DevEx 2025 (9 Jul 2025, 3,500 devs and managers): "50% report losing 10+ hours per week", "largely due to organizational inefficiencies". Context switching between tools is named as a top time-waster.
- Source: https://www.atlassian.com/blog/bitbucket/developer-experience-report-2025
- What it measures: all organisational friction, not approvals specifically. I found no credible primary source that measures hours lost to approvals alone. Say "friction", not "approvals".

## Proposed lines

**(a) Film narration (spoken, 17 words)**
> "Splunk puts unplanned downtime at six hundred billion dollars a year for the world's biggest companies."

Alternative (16 words, ties the cost to change): "One hour of downtime costs most large companies over three hundred thousand dollars. That's ITIC's 2024 survey."

**(b) On-screen stat card**
> **$300,000+**
> one hour of downtime, for 9 in 10 mid-size and large companies
>
> **87%** of serious outages "could have been avoided with better management, processes or configuration"
>
> *Sources: ITIC Hourly Cost of Downtime 2024; Uptime Institute Annual Outage Analysis 2026*

**(c) README / Devpost impact (2 lines)**
> Downtime now costs the Global 2000 an estimated $600B a year (Splunk/Oxford Economics, 2026), and 9 in 10 mid-size and large firms put one hour at over $300,000 (ITIC, 2024).
> Uptime Institute finds 87% of impactful outages were avoidable with better processes or configuration. Ouch adds that process step to AI agents' changes, without slowing people down.

**(d) Honest "what Ouch could save" framing**
Ouch does not predict outages, and it does not judge code. It holds one kind of change for a human: an agent's change to work your team has already linked to a decision, an incident or a customer. So the fair comparison is not "Ouch prevents $X". It is one held change, costing a reviewer a few minutes, against one outage hour, which costs most large firms over $300,000 (ITIC). If Ouch catches even one such change a year that would have become an incident, it has paid for itself many times over. And because only linked work is held, the rest of the board flows without the approval flood that costs developers hours every week.

Suggested film wording: "One held change: a few minutes of a person's time. One hour of outage: over three hundred thousand dollars."
