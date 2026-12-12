const noJsdoc = {
  meta: {
    type: "problem",
    docs: { description: "Disallow JSDoc block comments" },
    schema: [],
    messages: { noJsdoc: "JSDoc blocks are not allowed; use a short line comment only where it adds value." },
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

export default { rules: { "no-jsdoc": noJsdoc } };
