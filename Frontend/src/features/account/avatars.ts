// The Backend stores only the id `<theme>-<name>`; an id it knows but this build does not falls back to the initials.
// `no-inline` keeps the pictures out of the JS bundle: they load only when shown.
const FILES = import.meta.glob<string>("../../assets/avatars/*/*.svg", {
  eager: true,
  query: "?url&no-inline",
  import: "default",
});

const NAMES = {
  work: [
    "laptop",
    "briefcase",
    "coffee",
    "chart",
    "calendar",
    "clipboard",
    "rocket",
    "lightbulb",
    "megaphone",
    "target",
    "pencil",
    "headphones",
    "camera",
    "folder",
    "mail",
    "phone",
    "notebook",
    "trophy",
    "puzzle",
    "compass",
  ],
  animal: [
    "cat",
    "dog",
    "fox",
    "owl",
    "panda",
    "rabbit",
    "bear",
    "penguin",
    "koala",
    "lion",
    "tiger",
    "elephant",
    "frog",
    "monkey",
    "deer",
    "turtle",
    "whale",
    "bee",
    "hedgehog",
    "raccoon",
  ],
  plant: [
    "cactus",
    "sunflower",
    "tulip",
    "rose",
    "fern",
    "bonsai",
    "maple",
    "pine",
    "palm",
    "bamboo",
    "lotus",
    "daisy",
    "clover",
    "mushroom",
    "succulent",
    "lavender",
    "cherry-blossom",
    "sprout",
    "aloe",
    "monstera",
  ],
  sport: [
    "soccer",
    "basketball",
    "volleyball",
    "tennis",
    "badminton",
    "table-tennis",
    "baseball",
    "rugby",
    "golf",
    "bowling",
    "boxing",
    "bicycle",
    "sneaker",
    "skateboard",
    "dumbbell",
    "medal",
    "whistle",
    "stopwatch",
    "chess",
    "surfboard",
  ],
  dessert: [
    "donut",
    "cupcake",
    "birthday-cake",
    "croissant",
    "macaron",
    "cookie",
    "mooncake",
    "flan",
    "waffle",
    "pancake",
    "pie",
    "egg-tart",
    "swiss-roll",
    "cinnamon-roll",
    "pretzel",
    "gingerbread",
    "ice-cream",
    "lollipop",
    "chocolate",
    "candy",
  ],
} as const;

export type AvatarTheme = keyof typeof NAMES;

export const AVATAR_THEMES = Object.keys(NAMES) as AvatarTheme[];

export const avatarIdsOf = (theme: AvatarTheme): string[] => NAMES[theme].map((name) => `${theme}-${name}`);

const URL_BY_ID = new Map<string, string>(
  Object.entries(FILES).map(([path, url]) => {
    const [theme = "", file = ""] = path.split("/").slice(-2);
    return [`${theme}-${file.replace(/\.svg$/, "")}`, url] as const;
  }),
);

export const AVATAR_FILE_IDS: readonly string[] = [...URL_BY_ID.keys()];

export const avatarUrl = (id: string | null | undefined): string | undefined =>
  id === null || id === undefined ? undefined : URL_BY_ID.get(id);

export const themeOf = (id: string | null): AvatarTheme =>
  AVATAR_THEMES.find((theme) => id?.startsWith(`${theme}-`)) ?? "work";
