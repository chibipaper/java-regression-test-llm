# AI Regression Test Generator

Reads a Spring Boot codebase and uses an LLM to automatically generate `@SpringBootTest` integration test classes — one per REST controller. A multi-stage agent pipeline analyses the code, designs test cases, writes the Java test class, compiles it against the real project (with self-healing), and produces a structured summary.

## How it works

```
Controller source
      │
      ▼
  [Planner]  ─── discovers all controllers, builds manifest.json
      │
      ▼
 [Stage A]   ─── LLM understands the code → structured summary JSON
      │
      ▼
 [Stage B]   ─── LLM designs test cases → test plan JSON array
      │
      ▼
 [Stage C]   ─── LLM writes @SpringBootTest class
      │
      ▼
 [Stage D]   ─── mvn test-compile → self-healing loop (up to N attempts)
      │
      ▼
 [Stage E]   ─── computes metrics, writes summary JSON
```

Each stage logs decisions to `output/decisions/{moduleId}.jsonl`.

---

## Requirements

- Node.js 18+ (uses native `fetch`)
- Maven + Java 17 (for compiling the fixture / your Spring Boot project)
- An OpenAI-compatible LLM endpoint (Ollama, OpenAI, etc.)

---

## Setup

**1. Install dependencies**

```bash
npm install
```

**2. Create config**

```bash
cp config.example.json config.json
```

Edit `config.json`:

```json
{
  "llm": {
    "baseUrl": "http://localhost:11434/v1",
    "apiKey": "your-key-here",
    "model": "qwen2.5-coder:7b",
    "temperature": 0.2,
    "maxTokens": 8192
  },
  "pipeline": {
    "maxSelfHealingAttempts": 3,
    "stageTimeoutMs": 120000,
    "enableCompilationValidation": true
  },
  "codebase": {
    "sourceDir": "./fixture",
    "buildTool": "maven"
  },
  "output": {
    "outputDir": "./output"
  }
}
```

`config.json` is gitignored. Never commit it — it may contain your API key.

| Field | Description |
|-------|-------------|
| `llm.baseUrl` | OpenAI-compatible API base URL |
| `llm.model` | Model name passed to the API |
| `llm.temperature` | Sampling temperature (0.2 recommended for code) |
| `pipeline.maxSelfHealingAttempts` | Max compile-and-fix iterations in Stage D |
| `pipeline.stageTimeoutMs` | Per-LLM-call timeout in milliseconds |
| `pipeline.enableCompilationValidation` | Set `false` to skip `mvn test-compile` |
| `codebase.sourceDir` | Path to the Spring Boot project root (must contain `pom.xml`) |
| `output.outputDir` | Where generated artifacts are written |

---

## CLI

```bash
# Run the full pipeline for one controller
node run.js --module UserController

# Run the planner, then process every discovered controller
node run.js --all

# Discover controllers and print the manifest — no LLM calls
node run.js --plan

# Run the pre-flight Maven compile check and exit
node run.js --preflight

# Use a non-default config path
node run.js --module UserController --config /path/to/config.json
```

Exit code `0` if all modules pass, `1` if any fail.

### Example output

```
Model: qwen2.5-coder:7b @ http://localhost:11434/v1
Parsed 10 Java files from ./fixture
Pre-flight: PASSED

[UserController] Stage A: Understanding code...
[UserController] Stage A: Understanding code                     ✓ (8.1s)
[UserController] Stage B: Designing test cases...
[UserController] Stage B: Designing 12 test cases               ✓ (6.2s)
[UserController] Stage C: Writing @SpringBootTest...
[UserController] Stage C: Writing @SpringBootTest                ✓ (22.4s)
[UserController] Stage D: Self-review (attempt 1/3)...
[UserController] Stage D: Compiling (attempt 1/3)...
[UserController] Stage D: Compiling (attempt 1/3)...             ✗ — 3 error(s)
[UserController] Stage D: Self-healing (attempt 2/3)...          ✓ (4.1s)
[UserController] Stage D: Compiling (attempt 2/3)...
[UserController] Stage D: Compiling (attempt 2/3)...             ✓ (3.2s)
[UserController] Stage E: Summarizing...
[UserController] Stage E: Summarizing                            ✓ (1.2s)
[UserController] Done — 10/12 test cases, PASSED compilation

── Final Summary ──────────────────────────────
Module                        Status
──────────────────────────────────────────────────
UserController                PASSED
──────────────────────────────────────────────────
```

---

## Output structure

```
output/
├── manifest.json                    ← all discovered controllers + endpoints
├── decisions/
│   └── {moduleId}.jsonl             ← append-only decision log, one JSON per line
├── summaries/
│   └── {moduleId}-summary.json      ← metrics, coverage, LLM summary
└── staging/
    └── {moduleId}/
        ├── {ClassName}IntegrationTest.java   ← last compiled version
        └── failed_attempt.java               ← present only on FAILED_VALIDATION
```

The generated test file is also written into the Spring Boot project at:
```
{sourceDir}/src/test/java/{package path}/{ClassName}IntegrationTest.java
```

### manifest.json

```json
[
  {
    "moduleId": "UserController",
    "controllerFqn": "com.example.controller.UserController",
    "controllerPath": "src/main/java/com/example/controller/UserController.java",
    "endpoints": [
      { "method": "GET",    "path": "/users",      "handlerMethod": "getAllUsers" },
      { "method": "POST",   "path": "/users",      "handlerMethod": "createUser" },
      { "method": "GET",    "path": "/users/{id}", "handlerMethod": "getUserById" },
      { "method": "PUT",    "path": "/users/{id}", "handlerMethod": "updateUser" },
      { "method": "DELETE", "path": "/users/{id}", "handlerMethod": "deleteUser" }
    ],
    "sliceFiles": ["UserController.java", "UserServiceImpl.java", "UserRepository.java", "User.java"]
  }
]
```

### {moduleId}-summary.json

```json
{
  "moduleId": "UserController",
  "timestamp": "2024-01-15T10:30:00Z",
  "endpoints": { "total": 5, "covered": 4 },
  "testCases": {
    "designed": 12,
    "generated": 10,
    "compilationStatus": "PASSED",
    "selfHealingIterations": 2
  },
  "estimatedCoverage": "80%",
  "knownGaps": ["DELETE /users/{id} — not covered in test plan"],
  "metrics": {
    "totalDurationMs": 45200,
    "stageBreakdown": { "A": 8100, "B": 6200, "C": 22400, "D": 7300, "E": 1200 },
    "tokenUsage": {
      "A": { "input": 1200, "output": 400 },
      "B": { "input": 600,  "output": 800 }
    }
  },
  "llmSummary": "UserController integration tests cover the core CRUD lifecycle..."
}
```

---

## Pipeline stages

| Stage | Name | Input | Output |
|-------|------|-------|--------|
| A | Understand | Controller + service + repo + entity + DTO source | Structured summary JSON |
| B | Design | Stage A summary | Test plan array (one object per test case) |
| C | Write | Full source + test plan | Java `@SpringBootTest` class source |
| D | Validate | Stage C Java source | Compiled test file in Spring Boot project |
| E | Summarize | All prior outputs | `{moduleId}-summary.json` |

**Stage D detail — self-healing loop:**

1. LLM self-review pass (`prompts/stageD-review.md`) — returns `PASS` or list of issues
2. If issues found, LLM fix applied (`prompts/stageD-fix.md`)
3. File copied to Spring Boot test directory → `mvn test-compile`
4. If compile fails: parse errors → fix prompt → retry (up to `maxSelfHealingAttempts`)
5. If all attempts fail: file removed from project, last attempt archived to `output/staging/{moduleId}/failed_attempt.java`, module marked `FAILED_VALIDATION`

**Compiler error types parsed:** `missing_import`, `undefined_symbol`, `type_mismatch`, `missing_annotation`, `syntax_error`, `other`

---

## Fixture project

`fixture/` is a minimal Spring Boot 3.x / Java 17 app used for development and testing. It includes:

- `UserController` — 5 endpoints (GET list, GET by id, POST, PUT, DELETE)
- `UserService` interface + `UserServiceImpl` — exercises interface-indirection resolution in the parser
- `UserRepository extends JpaRepository<User, Long>`
- `CreateUserRequest`, `UpdateUserRequest`, `UserResponse` DTOs
- `@Valid` + `@NotBlank` / `@Email` constraints
- `UserNotFoundException` → 404, duplicate email → 409
- H2 in-memory DB for both dev (`application.properties`) and test (`application-test.properties`)

Run the tool against it out of the box:

```bash
node run.js --module UserController
```

---

## Prompt templates

All prompts live in `prompts/` as plain markdown and can be edited without touching code. Variables use `{{doubleBraces}}` syntax.

| File | Used by |
|------|---------|
| `prompts/stageA.md` | Stage A — code analysis |
| `prompts/stageB.md` | Stage B — test design |
| `prompts/stageC.md` | Stage C — test writing |
| `prompts/stageD-review.md` | Stage D — self-review pass |
| `prompts/stageD-fix.md` | Stage D — compiler error fix |
| `prompts/stageE.md` | Stage E — summarization |

---

## What is NOT in Phase 1

- BullMQ / Redis job queues
- React dashboard
- Parallel module execution
- Gradle support
- HTML report generation
