export const journal = {
  info(entry: unknown) {
    process.stdout.write(JSON.stringify(entry) + '\n'); // EXPECT-NONE
  },
  write(text: string, n: number) {
    process.stdout.write(`${text} ${n}\n`); // EXPECT-NONE
  },
};
