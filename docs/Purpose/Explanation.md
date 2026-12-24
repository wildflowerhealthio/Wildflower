# Purpose Explanation

The project's values, what Wildflower is for, what would make a person stop trusting it, and how to weigh a piece of work against all three. Read it before deciding what matters in a ticket, a review or a design. The people it is for are in the [Use Cases Explanation](./Use%20Cases%20Explanation.md).

## Project Values

This project has three broad values that should guide its development.

### People

Most records systems store a patient: the part of a person that one organisation sees. Wildflower is for the whole person.
People know their own lives best, they deserve to be cared about, and what we build must not harm them.

- Wildflower tools give people the information and the explanation they deserve to have about their own health.
- Wildflower tools do not replace clinical or personal judgement.
- People with health questions are often worried, about a lab result they cannot judge or for someone they love. They are owed clarity without alarm, and without reassurance the record cannot back.
- The record is held in trust. Parts of it cannot be re-created and some failures have no repair, so avoiding those weighs more than any feature.

### Honesty

People show great trust when they put their health information into Wildflower. We earn and keep it by being honest.

- The record we store must be an honest foundation for anything built on it: each fact traces to where it came from, a guess is shown as a guess, and nothing is filled in silently.
- Every computation and suggestion in a Wildflower app must show its workings.
- The code is open source and written to be read. It is a tool for understanding what Wildflower does, as well as the thing that does it.

### Freedom

Health information should go wherever the person it is about wants it, and nowhere else.
The person chooses what goes into their record, who and what can read it, and what to do with what they learn.

- The record is kept in an open standard, so information can move freely into Wildflower and out of it.
- SMART on FHIR lets a person pick their own app for anything, and approve exactly what it sees.

### What we're willing to accept

- We give no judgement or direction of our own. That would sometimes help, and it is still not ours to give.
- Honest communication is worth appearing noncommittal and too nerdy.
- We don't hold people's data, lock them in or close the code, which rules out the usual ways to make money. It will be hard for this project to reward its developers.

## A health record of your own

Wildflower is a personal health record: what an EMR is to a hospital, kept by the person it is about. The reasons to use it form a tree.

### It is yours

- The record runs on the person's own device, and no company holds it for them.
- It is kept in an open standard (FHIR), so it outlives any one app, this one included.
- Every fact in it can be traced to where it came from.

### Everything connects

- Lab results, pharmacy records and wearable data come into the one record.
- Records from different places link to each other, and the person can see each link.

### All of it works for you

With the whole record in one place, a person can use the lab results, the doses and the sleep together. That is where answers come from:

- **Experiment.** Change one thing and see what follows: a later coffee and that night's sleep, a new medication and next month's lab result, a training block and resting heart rate.
- **Advocate.** Bring a clinician a dated record of doses and responses, so the conversation starts from more than recollection.
- **Stay oriented.** See a lab result that keeps changing in its context: what it was, what changed around it, what was done about it.
- **Judge seriousness.** Know how worried to be about a measurement, and what it calls for next.

Apps are how this happens. An app the person approves can read across the record, and not only the data that app created. Any app that speaks the open standard can ask for access, and the person approves exactly what it sees. A catalog lists apps to pick from, and someone who can code can build their own.

The first two branches are what make the third possible and worth believing. Few people will come for them alone: they come because the record answered something for them or for someone they care about.

## Who it is for now

- **Developers, today.** They can judge for themselves the risk of putting health data into software that has not launched, and they can read the record directly.
- **People who want to analyse their own health, next.** They will log daily and connect a wearable to get an answer, and they will check how the answer was reached.
- **The people in the [Use Cases Explanation](./Use%20Cases%20Explanation.md), in time.** Several of them are not analysts and would not read a data model. They set the direction; they are not who uses it this month.

## The chain of trust

Each step depends on the person believing the one before it.

1. **Import.** The first thing a new user does is bring in lab results or pharmacy records. The importer shows what it will write before it writes anything.
2. **Linking.** Records from different places connect: this lab result belongs with that prescription. The person can see each link and why it was made. This is the first moment Wildflower does something they could not do with a folder of PDFs.
3. **One chart.** Labs and doses appear side by side. The chart is only as believable as the links under it.
4. **Daily entries.** Someone who believes the chart will connect a wearable and log a coffee. Someone who doubts it will not.

So the importer and its screens are the first screen of the product, and work that makes linking correct or visible is product work.

## What breaks trust

- **An opaque box.** A person should never have to take Wildflower's word. Every fact on screen traces to where it came from: which file, which server, which import.
- **A record that is quietly wrong.** A dose counted twice, a lab duplicated or given the wrong date, a unit mixed up, a record linked to the wrong thing. The person reasons from it with confidence, and so does the clinician they show it to. A fact that can be traced can be caught; a wrong fact with no trail cannot.
- **Losing the data.** Imported records can be imported again. Entries made by hand cannot be re-created, which makes them the most valuable data in the record.
- **Someone else seeing it.** Health records reaching a person or a program their owner did not choose is the failure with no repair. One person's records appearing in another person's health record is the same failure.

## How an app on the record speaks about health

These hold for the apps in this repository, and are what to ask of any other.

- **It reports what a published instrument says and gives no opinion of its own.** It names the instrument, shows the category, and quotes the source's explanation.
- **It shows its working.** It lists the inputs it used, with their dates, so the person or a clinician can check them.
- **It declines when it cannot compute honestly.** With an input missing, out of date or in an unexpected unit, it says so and shows no result.
- **It carries the next step along with the category.** Where the source says what a category calls for, the app says it too.
- **It surfaces orders without outcomes.** A test or referral that was ordered and has no result is worth showing beside the results it was ordered for.
- **It calls a pattern a pattern.** For one person's data it shows the days behind a claim, says when there are too few of them, and does not call a pattern a cause.

## Weighing a piece of work

Four questions, for a ticket, a design or a review:

- Which branch of the tree does this serve, and how much closer does it bring an answer someone can see?
- Which link in the chain of trust does it touch?
- Could it cause one of the four breaks? If so, what would show that it has not?
- If it serves none of these, what is it for? Making the code easier to understand and correct is a good answer; say so.

## Related

- [Use Cases Explanation](./Use%20Cases%20Explanation.md) — the people and situations behind the tree
- [Threat Model Explanation](../Security/Threat%20Model%20Explanation.md) — who the app defends against, and how
- [Style Guide Reference](../Style/Style%20Guide%20Reference.md) — how the code is written
