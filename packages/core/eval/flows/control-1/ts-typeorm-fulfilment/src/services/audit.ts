let counter = 0;

export const audit = {
  info(..._args: unknown[]) {
    counter += 1;
  },
  count() {
    return counter;
  },
};
