export default {
  meta: {
    type: "problem",
    docs: { description: "Disallow JSDoc block comments (/** ... */)" },
    schema: [],
    messages: {
      noJsdoc: "JSDoc blocks are not allowed. Use a short // comment, or rename the code so it explains itself.",
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (comment.type === "Block" && comment.value.startsWith("*")) {
            context.report({ loc: comment.loc, messageId: "noJsdoc" });
          }
        }
      },
    };
  },
};
