/** Names the decorator itself: `Inject` for both `@Inject` and `@Inject(Token)`. */
function decoratorName(decorator) {
  const expression = decorator.expression;
  if (expression.type === 'Identifier') {
    return expression.name;
  }
  if (
    expression.type === 'CallExpression' &&
    expression.callee.type === 'Identifier'
  ) {
    return expression.callee.name;
  }
  return undefined;
}

/**
 * NestJS infers constructor dependencies from metadata that the compiler emits
 * alongside decorators. The fast tools this repository builds with (esbuild
 * behind tsx and tsup) do not emit that metadata, so an undecorated dependency
 * is injected as `undefined` with no error at startup. Requiring an explicit
 * `@Inject(Token)` makes dependency injection independent of the compiler.
 * @type {import('eslint').Rule.RuleModule}
 */
export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      missingInject:
        'Inject this dependency explicitly with @Inject(Token). The build tools emit no decorator metadata, so it would otherwise be injected as undefined.',
    },
  },
  create(context) {
    return {
      'ClassDeclaration, ClassExpression'(classNode) {
        // Only classes NestJS manages are decorated; plain classes keep normal constructors.
        if (!classNode.decorators?.length) {
          return;
        }
        const constructorNode = classNode.body.body.find(
          (member) =>
            member.type === 'MethodDefinition' && member.kind === 'constructor',
        );
        if (!constructorNode) {
          return;
        }
        for (const parameter of constructorNode.value.params) {
          const decorators =
            parameter.decorators ?? parameter.parameter?.decorators ?? [];
          const hasInject = decorators.some(
            (decorator) => decoratorName(decorator) === 'Inject',
          );
          if (!hasInject) {
            context.report({ node: parameter, messageId: 'missingInject' });
          }
        }
      },
    };
  },
};
