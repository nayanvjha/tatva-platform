/**
 * G-04 task 7: web onboarding (`docs/05_WEBSITE.md` 4.14), the web twin of the phone steps: the
 * consent sheet's words come from the sign-in form; name, role and area use the phone's wording.
 */
export const WELCOME_COPY = {
  metaTitle: 'Welcome to Tatva',
  step: (n: number, total: number) => `Step ${n} of ${total}`,
  consent: {
    title: 'Before you start',
    body: 'Read the privacy notice and terms, then agree to continue.',
    agree: 'Agree and continue',
    saving: 'Saving your choice',
    failed: "We couldn't save your agreement. Nothing has been stored yet. Try again.",
  },
  name: {
    title: 'What should we call you?',
    lede: 'Professionals and homeowners see this name in messages. Please use your real name.',
    label: 'Your name',
    invalid: 'Enter your name using letters.',
    failed: "We couldn't save your name. Try again.",
  },
  role: {
    title: 'How will you use Tatva?',
    homeowner: 'I am planning my home',
    homeownerBody: 'Find ideas, products and professionals for your home.',
    professional: 'I am a home professional',
    professionalBody: 'Show your work and get enquiries from homeowners.',
    choose: 'Choose one to continue.',
    failed: "We couldn't save your choice. Try again.",
  },
  area: {
    title: 'Where is your home?',
    lede: 'We use this to show professionals who work near you.',
    label: 'Area',
    skip: 'Skip for now',
    failed: "We couldn't save your area. Try again.",
  },
  pro: {
    title: 'Set up your professional profile',
    body: 'Your profile, work and verification documents are set up in the Tatva app.',
  },
  continue: 'Continue',
  saving: 'Saving',
  signIn: 'Sign in to continue',
} as const;
