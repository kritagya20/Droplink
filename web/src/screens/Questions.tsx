import type { ReactNode } from "react";

interface Group {
  title: string;
  items: { question: string; answer: ReactNode }[];
}

const groups: Group[] = [
  {
    title: "Sending",
    items: [
      {
        question: "Why do we both have to keep the page open?",
        answer:
          "Because the file goes from your device to theirs, with no stop in between. It is like handing it over in person: if one of you walks away, there is nobody to take it.",
      },
      {
        question: "What can I send?",
        answer: "One file at a time, up to 50 MB. To send several files or a folder, zip them first.",
      },
      {
        question: "Does the other person need an account or an app?",
        answer: "No. Your link opens in the browser they already have.",
      },
      {
        question: "Where does the file end up?",
        answer:
          "It waits on the page until you press Save. Then it goes to your usual downloads folder. If you close the page before saving, it is gone.",
      },
    ],
  },
  {
    title: "Privacy",
    items: [
      {
        question: "Can Droplink see my file?",
        answer:
          "No. Our server introduces the two devices, so it sees their internet addresses and that they connected. It never gets the file, its name or its size. Cloudflare delivers this page and helps the devices find each other, so it sees the addresses too.",
      },
      {
        question: "What does the other person learn about me?",
        answer:
          "Your internet address, because the two devices talk directly. It can hint at your rough location. So connect only with people you know.",
      },
      {
        question: "What does “Only you two on this line” mean?",
        answer:
          "The link and the QR code carry a secret that never reaches our server. Both devices use it to prove that nobody has slipped in between, not even us. A typed code is too short to carry it, so then we say that the line is not checked.",
      },
      {
        question: "Is a file I receive safe to open?",
        answer:
          "We cannot look inside it, so we cannot tell. Accept files only from people you know, and only if you expect them.",
      },
    ],
  },
  {
    title: "When it does not work",
    items: [
      {
        question: "It says that the string will not reach",
        answer:
          "Some mobile and office networks block direct connections. Put both devices on the same Wi-Fi, or switch one of them to another network.",
      },
      {
        question: "The link or code does not work",
        answer: "An invitation lasts 10 minutes and works for one person. Ask for a new one.",
      },
      {
        question: "The connection dropped halfway",
        answer: "Connect again and send the file from the beginning. Droplink cannot continue a half-sent file yet.",
      },
      {
        question: "The first connection takes a minute",
        answer: "Our server goes to sleep when nobody uses it. The first person after a quiet spell wakes it up.",
      },
    ],
  },
];

/** Questions by topic; each opens in place, and several can stay open. */
export function Questions({ name, level }: { name: "questions" | "answers"; level: "h2" | "h3" }) {
  const Title = level;
  return (
    <div className="questions">
      {groups.map(({ title, items }, group) => (
        <section key={title} data-testid={`${name}__topic_section`}>
          <Title data-testid={`${name}__topic_heading`}>{title}</Title>
          {items.map(({ question, answer }, item) => (
            // The first answer is the one people miss most, so it is already open.
            <details key={question} open={group === 0 && item === 0} data-testid={`${name}__item_card`}>
              <summary data-testid={`${name}__item_btn`}>
                {question}
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M3 6 L8 11 L13 6" />
                </svg>
              </summary>
              <p data-testid={`${name}__answer_text`}>{answer}</p>
            </details>
          ))}
        </section>
      ))}
    </div>
  );
}
