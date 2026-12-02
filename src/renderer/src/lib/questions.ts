import { dayIndex } from './time';

// One question per day, the same for both partners (picked by date).
export const QUESTIONS = [
  'What is a small thing I did recently that made you smile?',
  'If we could teleport anywhere for one evening, where would we go?',
  'What song reminds you of us?',
  'What is your favourite memory of our first month together?',
  'What is something you want us to try together this year?',
  'Describe your perfect lazy Sunday with me.',
  'What is one habit of mine you secretly love?',
  'What would our cat say about us if it could talk?',
  'What is the best meal we have ever shared?',
  'What is a dream you have never told anyone?',
  'Which movie should we watch together next?',
  'What made you laugh the hardest this week?',
  'If we opened a tiny shop together, what would it sell?',
  'What is something you are proud of yourself for lately?',
  'What is your favourite way I show you love?',
  'Where do you see us in five years?',
  'What is a place from your childhood you want to show me?',
  'What is the cutest thing about me that I do not know about?',
  'What would be on the menu at our wedding, or our dream party?',
  'Which season feels the most like us, and why?',
  'What is one thing you want to learn this year?',
  'What is your comfort snack when you miss me?',
  'If today had a soundtrack, what would the first song be?',
  'What is a tiny tradition we should start?',
  'What do you think about right before you fall asleep?',
  'What was your first impression of me?',
  'What is something that always cheers you up?',
  'Pick a superpower for each of us.',
  'What is the most spontaneous thing you want to do together?',
  'What is a compliment you will never forget?',
  'What would your perfect date look like right now?',
  'What is something you are looking forward to next month?',
  'If we wrote a book about us, what would the title be?',
  'What is a smell that reminds you of me?',
  'What is the bravest thing you have ever done?',
  'Which of our photos is your favourite, and why?',
  'What is a small luxury that makes your day better?',
  'If we had a theme song, what would it be?',
  'What is one thing I could do this week to make you feel loved?',
  'What would you name our next pet?',
  'What is the nicest thing a stranger has ever done for you?',
  'What is your favourite thing we do when we are apart?',
  'What is a hobby you would love to share with me?',
  'What city should we live in for a month?',
  'What is a word that describes us perfectly?',
  'What is your earliest happy memory?',
  'If you could relive one day with me, which would it be?',
  'What is something new you learned about me recently?',
  'What does home feel like to you?',
  'Describe me in three words.',
];

export function questionFor(d = new Date()) {
  return QUESTIONS[dayIndex(d) % QUESTIONS.length];
}

export function questionIndex(d = new Date()) {
  return dayIndex(d) % QUESTIONS.length;
}
