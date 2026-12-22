export const ISSUES = "https://github.com/yountdev/offroast/issues/new";

export const feedbackUrl = (kind: "bug" | "feature") =>
  kind === "bug"
    ? `${ISSUES}?template=bug.yml&version=${encodeURIComponent(`${__APP_VERSION__}+${__APP_BUILD__}`)}`
    : `${ISSUES}?template=feature.yml`;

export const helpFeedbackUrl = (topic: string) => `${ISSUES}?template=help.yml&topic=${encodeURIComponent(topic)}`;
