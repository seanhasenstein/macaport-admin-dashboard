const colors = {
  unfulfilled: {
    backgroundColor: '#fee2e2',
    lightBackgroundColor: '#f8e3e3',
    color: '#991b1b',
    // Lighter than the text colour, for dots and bars.
    dot: '#dc2626',
  },
  backordered: {
    backgroundColor: '#f9e7fb',
    lightBackgroundColor: '#fae8ff',
    color: '#86198f',
    // Lighter than the text colour, for dots and bars.
    dot: '#c026d3',
  },
  printed: {
    backgroundColor: '#ffedd5',
    lightBackgroundColor: 'ffedd5',
    color: '#c2410c',
  },
  fulfilled: {
    backgroundColor: '#fef9c3',
    lightBackgroundColor: '#f8f3de',
    color: '#a16207',
    // Lighter than the text colour, for dots and bars.
    dot: '#eab308',
  },
  partiallyShipped: {
    backgroundColor: '#fae8ff',
    lightBackgroundColor: '#fae8ff',
    color: '#86198f',
  },
  shipped: {
    backgroundColor: '#d1fae5',
    lightBackgroundColor: '#e6faf2',
    color: '#065f46',
    // Lighter than the text colour, for dots and bars.
    dot: '#059669',
  },
  canceled: {
    backgroundColor: '#ecf1fb',
    lightBackgroundColor: '#ecf1fb',
    color: '#224fb3',
  },
};

export { colors };
