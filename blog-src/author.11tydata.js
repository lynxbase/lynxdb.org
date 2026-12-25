// One archive per author with a public handle. Keep the blog's ordering for series.
export default {
  layout: 'base',
  pagination: {
    data: 'site.authors',
    size: 1,
    alias: 'profile',
    before: (names, data) => names.filter(name => data.site.authors[name].handle),
  },
  permalink: ({ site, profile }) => `@${site.authors[profile].handle}/index.html`,
  eleventyComputed: {
    title: data => data.profile,
    description: data => `Articles by ${data.profile} on the LynxDB engineering blog.`,
    image: data => '/' + data.site.authors[data.profile].picture,
  },
};
