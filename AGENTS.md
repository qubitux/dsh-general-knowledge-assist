# Project Overview
This is a DeepSeek Harness (DSH) plugin project designed to teach beginners how to learn an unfamiliar domain from scratch.

# Coding Standards
1. Every function and variable must have a concise English comment.
2. This is an open-source project; *documentation* must be maintained in both Chinese and English.
3. Whenever a new file is added, explicitly explain its purpose and provide the complete file dependency graph.
4. Clearly report any non-basic functions, features, or architectural designs used.

# Feature Design
- If a helper function is not complex enough to warrant extraction, inline it directly inside its caller function.
- For any newly added feature, evaluate whether its parameters should be user-configurable, and let the project owner decide whether to modify files under `src/client/`.

## Criteria for Extracting a Standalone Function
- Encapsulates domain/business logic
- Reusable across multiple call sites
- Complex logic
- Improves readability
- Simplifies debugging
