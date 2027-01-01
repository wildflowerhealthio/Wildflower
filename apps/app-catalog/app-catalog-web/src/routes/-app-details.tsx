import { Link } from '@tanstack/react-router'
import { type AppCatalog, requestedAccessOf } from '@wildflowerhealthio/app-catalog-core-js'
import { Array, Option, pipe } from 'effect'
import { Fragment, type JSX, type ReactNode } from 'react'

import { AppSetUp } from './-app-set-up.tsx'
import { Screenshots } from './-screenshots.tsx'
import styles from './-app-details.module.css'

/** A titled part of the page. */
const Section = ({
  title,
  children,
}: {
  readonly title: string
  readonly children: ReactNode
}): JSX.Element => (
  <section className={styles['app-details__section']}>
    <h2 className={styles['app-details__section-title']}>{title}</h2>
    {children}
  </section>
)

const PhraseList = ({ phrases }: { readonly phrases: readonly string[] }): JSX.Element => (
  <ul className={styles['app-details__phrases']}>
    {phrases.map((phrase) => (
      <li key={phrase} className={styles['app-details__phrase']}>
        {phrase}
      </li>
    ))}
  </ul>
)

/**
 * What the app asks to access, with what its sign-in needs folded beneath.
 * An app that asks for nothing beyond signing in is told from one whose
 * entry doesn't say.
 */
const RequestedAccessSection = ({ app }: { readonly app: AppCatalog.App }): JSX.Element => (
  <Section title="What it asks to access">
    {requestedAccessOf(app).pipe(
      Option.map(({ accessPhrases, signInPhrases }) => (
        <Fragment key="access">
          {Array.isNonEmptyReadonlyArray(accessPhrases) ? (
            <PhraseList phrases={accessPhrases} />
          ) : (
            <p className={styles['app-details__text']}>Nothing beyond signing you in.</p>
          )}
          {pipe(
            signInPhrases,
            Option.liftPredicate(Array.isNonEmptyReadonlyArray),
            Option.map((phrases) => (
              <details key="sign-in" className={styles['app-details__sign-in']}>
                <summary>To sign you in</summary>
                <PhraseList phrases={phrases} />
              </details>
            )),
            Option.getOrNull
          )}
        </Fragment>
      )),
      Option.getOrElse(() => (
        <p className={styles['app-details__text']}>
          The catalog doesn’t say. Your server shows you when you sign in.
        </p>
      ))
    )}
  </Section>
)

/** A place to reach an app's support: where its link goes, and what it reads. */
interface ContactAddress {
  readonly href: string
  readonly text: string
}

/** The addresses `contact` gives. */
const addressesOf = ({ email, phone, url }: AppCatalog.Contact): readonly ContactAddress[] =>
  Array.getSomes([
    Option.map(Option.fromNullable(email), (text) => ({ href: `mailto:${text}`, text })),
    Option.map(Option.fromNullable(phone), (text) => ({ href: `tel:${text}`, text })),
    Option.map(Option.fromNullable(url), (href) => ({ href, text: new URL(href).host })),
  ])

/** One way to reach the app's support, by each address it gives. */
const ContactItem = ({ contact }: { readonly contact: AppCatalog.Contact }): JSX.Element => (
  <li>
    {contact.title}
    {addressesOf(contact).map(({ href, text }, index) => (
      <Fragment key={href}>
        {index === 0 ? ': ' : ', '}
        <a href={href}>{text}</a>
      </Fragment>
    ))}
  </li>
)

/**
 * Everything the catalog says of `app` that helps a person decide whether to
 * use it: what it does, who it is for, what it asks to access, and who
 * stands behind it.
 */
function AppDetails({ app }: { readonly app: AppCatalog.App }): JSX.Element {
  return (
    <article className={styles['app-details']}>
      <p className={styles['app-details__back']}>
        <Link to="/">All apps</Link>
      </p>
      <header className={styles['app-details__header']}>
        <img className={styles['app-details__icon']} src={app.iconUrl} alt="" />
        <div>
          <h1 className={styles['app-details__name']}>{app.name}</h1>
          <p className={styles['app-details__publisher']}>
            Published by{' '}
            {Option.fromNullable(app.publisher.url).pipe(
              Option.map((publisherUrl) => (
                <a key="publisher" href={publisherUrl}>
                  {app.publisher.name}
                </a>
              )),
              Option.getOrElse(() => app.publisher.name)
            )}
          </p>
        </div>
      </header>
      <p className={styles['app-details__lede']}>{app.descriptionShort}</p>
      <AppSetUp app={app} />
      {pipe(
        app.screenshots ?? [],
        Option.liftPredicate(Array.isNonEmptyReadonlyArray),
        Option.map((screenshotUrls) => (
          <Screenshots key="screenshots" appName={app.name} screenshotUrls={screenshotUrls} />
        )),
        Option.getOrNull
      )}
      {/* Some entries say the same in both descriptions: once is enough. */}
      {app.description === app.descriptionShort ? null : (
        <Section title="What it does">
          <p className={styles['app-details__text']}>{app.description}</p>
        </Section>
      )}
      {Option.fromNullable(app.eligibilityCriteria).pipe(
        Option.map((eligibilityCriteria) => (
          <Section key="eligibility" title="Who it’s for">
            <p className={styles['app-details__text']}>{eligibilityCriteria}</p>
          </Section>
        )),
        Option.getOrNull
      )}
      <RequestedAccessSection app={app} />
      <Section title="Policies and support">
        <ul className={styles['app-details__links']}>
          <li>
            <a href={app.privacyPolicyUrl}>Privacy policy</a>
          </li>
          <li>
            <a href={app.termsOfServiceUrl}>Terms of service</a>
          </li>
          {Option.fromNullable(app.helpUrl).pipe(
            Option.map((helpUrl) => (
              <li key="help">
                <a href={helpUrl}>Help</a>
              </li>
            )),
            Option.getOrNull
          )}
          {/* Two contacts may share a title, so each is keyed by its addresses too. */}
          {app.contacts.map((contact) => (
            <ContactItem key={JSON.stringify(contact)} contact={contact} />
          ))}
        </ul>
      </Section>
    </article>
  )
}

export { AppDetails }
