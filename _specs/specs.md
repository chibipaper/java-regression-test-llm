# AI Regression Test Generator — Claude Code Spec



## Project purpose



Build a Node.js CLI tool that reads a Spring Boot codebase and uses an LLM to

automatically generate `@SpringBootTest` integration test classes — one per

REST controller. The tool uses a multi-stage agent pipeline (understand → design

→ write → validate → summarize) with Maven compilation as the ground-truth

validator. A React dashboard and BullMQ-based orchestration are planned for

later phases. **Phase 1 is a single-module, sequential CLI with no queue or UI.**



---



## Phase 1 scope (build this first)



A single command — `node run.js --module UserController` — that:



1. Reads config from `config.json`

2. Runs the Spring Boot parser to build the vertical slice for the named controller

3. Runs stages A → B → C → D → E sequentially

4. Writes the generated test file to the correct location in the Spring Boot project

5. Outputs decision logs, a summary JSON, and prints human-readable progress to stdout



`node run.js --all` runs the planner first, then processes every discovered

module sequentially (no parallelism in Phase 1).



Do not build BullMQ, Redis, the React dashboard, or the orchestrator in Phase 1.



---



## Repository layout



```

ai-regression-tool/

├── CLAUDE.md                        ← this file

├── config.json                      ← runtime config (gitignored for API key)

├── config.example.json              ← committed template with placeholder values

├── run.js                           ← CLI entry point

│

├── src/

│   ├── lib/

│   │   ├── config.js                ← loads and validates config.json

│   │   ├── llm.js                   ← OpenAI-compatible HTTP client

│   │   ├── logger.js                ← JSONL decision log writer

│   │   ├── compiler.js              ← mvn test-compile, error parser, staging

│   │   └── promptLoader.js          ← loads prompt templates from /prompts/

│   │

│   ├── parser/

│   │   ├── springBootParser.js      ← discovers controllers, services, repos, entities

│   │   └── sliceBuilder.js          ← assembles vertical slice per controller

│   │

│   ├── agents/

│   │   ├── planner.js               ← scans codebase, emits manifest.json

│   │   ├── stageA.js                ← understand code → structured summary JSON

│   │   ├── stageB.js                ← design tests → test plan JSON array

│   │   ├── stageC.js                ← write @SpringBootTest class

│   │   ├── stageD.js                ← compile, self-heal loop, staging logic

│   │   └── stageE.js                ← summarize → module-summary.json

│   │

│   └── pipeline.js                  ← orchestrates A→B→C→D→E for one module

│

├── prompts/                         ← prompt templates, plain markdown, editable

│   ├── stageA.md

│   ├── stageB.md

│   ├── stageC.md

│   ├── stageD-review.md             ← LLM self-review prompt

│   ├── stageD-fix.md                ← compiler-error fix prompt

│   └── stageE.md

│

├── fixture/                         ← minimal Spring Boot app for dev/testing

│   ├── pom.xml

│   └── src/

│       └── main/java/com/example/

│           ├── ExampleApplication.java

│           ├── controller/

│           │   └── UserController.java

│           ├── service/

│           │   ├── UserService.java          ← interface (intentional indirection)

│           │   └── UserServiceImpl.java      ← concrete implementation

│           ├── repository/

│           │   └── UserRepository.java

│           ├── entity/

│           │   └── User.java

│           └── dto/

│               ├── CreateUserRequest.java

│               └── UserResponse.java

│

└── output/                          ← all generated artifacts (gitignored)

    ├── manifest.json

    ├── decisions/

    │   └── {moduleId}.jsonl

    ├── summaries/

    │   └── {moduleId}-summary.json

    └── staging/

        └── {moduleId}/              ← test files held here until Stage D passes

```



---



## config.json schema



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



`config.js` must throw a clear error message if required fields are missing.

Never log the API key. Mask it in any debug output as `sk-***`.



---



## Parser — springBootParser.js



Port the logic from the existing Python `springboot_parser.py` and

`slice_builder.py`. The parser is responsible for:



**Discovery (`springBootParser.js`):**

- Recursively walk `sourceDir` for `.java` files

- Classify each file by annotation: `@RestController` → controller,

  `@Service` → service, `@Repository` → repository, `@Entity` → entity

- For DTOs: files in `dto/` or `request/` or `response/` packages, or files

  with names ending in `Request`, `Response`, `Dto`

- Extract from each file: class name, package, fully qualified name, file path,

  annotations present, implemented interfaces, extended classes

- Return a flat registry: `Map<fqn, FileRecord>`



**Slice assembly (`sliceBuilder.js`):**

- Given a controller `FileRecord`, resolve its full vertical slice:

  - Controller → find `@Autowired` / constructor-injected fields → resolve to

    service FQNs

  - **Interface indirection fix (Level 2):** if the resolved type is an

    interface (no `@Service` annotation), find the concrete implementation by

    looking for a class that has `implements {InterfaceName}` in the registry.

    Prefer classes whose name ends in `Impl`.

  - Service → find its repository dependencies the same way

  - Repository → find the entity it extends (e.g. `JpaRepository<User, Long>`)

  - Collect all DTOs used in the controller's method signatures

- Return a `SlicePacket`: `{ controller, services, repositories, entities, dtos }`

  where each is a `FileRecord` with its source code attached



---



## Agent design



### planner.js



Input: full file registry from parser  

Process: group files by controller; for each controller, call `sliceBuilder`  

Output: write `output/manifest.json` — array of `ModuleDescriptor`:



```json

[

  {

    "moduleId": "UserController",

    "controllerFqn": "com.example.controller.UserController",

    "controllerPath": "src/main/java/com/example/controller/UserController.java",

    "endpoints": [

      { "method": "GET", "path": "/users", "handlerMethod": "getAllUsers" },

      { "method": "POST", "path": "/users", "handlerMethod": "createUser" }

    ],

    "sliceFiles": ["UserController.java", "UserServiceImpl.java", "UserRepository.java", "User.java"]

  }

]

```



Also log the manifest write as the planner's first decision entry.



---



### stageA.js — Understand code



Input: `ModuleDescriptor` + full `SlicePacket` source code  

Prompt: `prompts/stageA.md`  

LLM task: analyse the slice and return structured JSON:



```json

{

  "modulePurpose": "Manages user CRUD operations",

  "endpoints": [

    {

      "method": "POST",

      "path": "/users",

      "requestShape": "CreateUserRequest { name: string, email: string }",

      "responseShape": "UserResponse { id: long, name: string, email: string }",

      "businessRules": ["email must be unique", "name must not be blank"],

      "authRequired": false,

      "notableEdgeCases": ["duplicate email returns 409"]

    }

  ],

  "dependencies": ["UserService", "UserRepository"],

  "authModel": "none | jwt | session",

  "testDataNotes": "Requires a User row in DB before GET/PUT/DELETE tests"

}

```



Output: write `output/decisions/{moduleId}.jsonl` entry for stage A, return

the structured summary for use by stage B.



**Important:** stage B receives this summary JSON, NOT the raw source code.

This keeps the stage B prompt focused and the token count predictable.



---



### stageB.js — Design tests (tester persona)



Input: stage A summary JSON  

Prompt: `prompts/stageB.md`  



System prompt persona: "You are a senior QA engineer specialising in Spring Boot

integration testing. Your job is to design test cases that maximally cover this

module — happy paths, error scenarios, boundary conditions, and auth edge cases.

Think about what could go wrong, not just what should go right."



LLM task: return a JSON array of test cases:



```json

[

  {

    "testName": "createUser_withValidRequest_returns201",

    "endpoint": { "method": "POST", "path": "/users" },

    "scenario": "Valid name and unique email",

    "testData": { "name": "Alice", "email": "alice@example.com" },

    "expectedStatus": 201,

    "expectedResponseFields": ["id", "name", "email"],

    "category": "happy_path"

  },

  {

    "testName": "createUser_withDuplicateEmail_returns409",

    "endpoint": { "method": "POST", "path": "/users" },

    "scenario": "Email already exists in DB",

    "testData": { "name": "Bob", "email": "alice@example.com" },

    "expectedStatus": 409,

    "category": "error_scenario",

    "setupRequired": "insert a user with email alice@example.com before running"

  }

]

```



Output: log to decisions JSONL, return test plan array for stage C.



---



### stageC.js — Write tests



Input: full `SlicePacket` source code + stage B test plan array  

Prompt: `prompts/stageC.md`  



LLM task: generate a single Java test class. Requirements to enforce in prompt:



- Annotation: `@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)`

- Use `TestRestTemplate` (autowired) for HTTP calls

- Use H2 in-memory DB for test isolation — include `src/test/resources/application-test.properties` if not already present

- Each test case from the plan becomes exactly one `@Test` method

- Method names match the `testName` from the plan exactly

- Use `@BeforeEach` for shared setup (e.g. inserting prerequisite test data)

- Use `@AfterEach` or `@Transactional` for cleanup where appropriate

- Include all necessary imports

- Package declaration must mirror the controller's package

- Class name: `{ControllerName}IntegrationTest`



Output: return raw Java source code as a string. Log the test plan coverage

(how many test cases from plan made it into the class) to decisions JSONL.



---



### stageD.js — Validate and fix



This is the most complex stage. Implement it carefully.



**Pre-flight (run once per pipeline run, not per module — call from pipeline.js):**

```

mvn test-compile -q --no-transfer-progress

```

Run this in `codebase.sourceDir`. If it fails, log a WARNING and set a flag

`preflightFailed: true` in pipeline state. Surface this prominently in stdout.

Do not abort — let the user decide. If preflightFailed, skip Stage D compilation

for all modules and mark them `SKIPPED_COMPILATION`.



**Staging:**

- Write the stage C output to `output/staging/{moduleId}/{ClassName}IntegrationTest.java`

- Determine the correct destination in the Spring Boot project:

  - Parse the package from the Java source: `package com.example.controller;`

  - Destination: `{sourceDir}/src/test/java/com/example/controller/{ClassName}IntegrationTest.java`

  - Create directory if it doesn't exist



**Self-healing loop (up to `maxSelfHealingAttempts`):**



```

iteration 1:

  LLM self-review pass (prompt: stageD-review.md)

    → ask: "Does this test class correctly implement the test plan? 

             Are there obvious errors? Return PASS or a list of issues."

  If PASS → proceed to compile

  If issues → apply LLM fix (prompt: stageD-fix.md), update staging file



compile:

  copy staging file → destination in Spring Boot project

  run: mvn test-compile -q --no-transfer-progress (in sourceDir)

  capture stdout + stderr



if compile succeeds → DONE, leave file in place, mark PASSED

if compile fails:

  parse compiler errors (see error parsing below)

  if attempts < maxSelfHealingAttempts:

    send fix prompt with current source + structured errors

    update staging file, increment attempt counter

    loop back to compile step

  else:

    REMOVE file from destination (critical — prevents polluting next module's compile)

    archive last attempt to output/staging/{moduleId}/failed_attempt.java

    mark module FAILED_VALIDATION

```



**Compiler error parsing:**

Maven compiler errors follow: `[ERROR] {filepath}:[{line},{col}] error: {message}`



Extract structured errors:

```json

[

  {

    "line": 23,

    "col": 8,

    "message": "cannot find symbol: variable userRepository",

    "type": "undefined_symbol"

  }

]

```



Classify `type` as one of: `missing_import`, `undefined_symbol`, `type_mismatch`,

`missing_annotation`, `syntax_error`, `other`.



**Log every iteration** to decisions JSONL:

```json

{

  "timestamp": "...",

  "stage": "D",

  "iteration": 2,

  "action": "compile",

  "errors": [...],

  "outcome": "failed",

  "duration_ms": 3200

}

```



**Output:** return `{ status: 'PASSED'|'FAILED_VALIDATION'|'SKIPPED_COMPILATION', attempts, finalPath }`



---



### stageE.js — Summarize



Input: outputs from all previous stages + stage D result  

Prompt: `prompts/stageE.md`  



LLM task: write a concise summary. Also compute non-LLM metrics here.



Output: write `output/summaries/{moduleId}-summary.json`:



```json

{

  "moduleId": "UserController",

  "timestamp": "2024-01-15T10:30:00Z",

  "endpoints": {

    "total": 5,

    "covered": 4

  },

  "testCases": {

    "designed": 12,

    "generated": 10,

    "compilationStatus": "PASSED",

    "selfHealingIterations": 2

  },

  "estimatedCoverage": "80%",

  "knownGaps": [

    "DELETE /users/{id} — not covered in test plan"

  ],

  "metrics": {

    "totalDurationMs": 45200,

    "stageBreakdown": {

      "A": 8100, "B": 6200, "C": 22400, "D": 7300, "E": 1200

    },

    "tokenUsage": {

      "A": { "input": 1200, "output": 400 },

      "B": { "input": 600, "output": 800 },

      "C": { "input": 2100, "output": 3200 },

      "D": { "input": 1800, "output": 900 },

      "E": { "input": 900, "output": 300 }

    }

  },

  "llmSummary": "UserController integration tests cover the core CRUD lifecycle..."

}

```



---



## logger.js — Decision log format



Every stage writes to `output/decisions/{moduleId}.jsonl` (append-only).

Each line is a valid JSON object:



```json

{

  "timestamp": "2024-01-15T10:30:00.000Z",

  "moduleId": "UserController",

  "stage": "C",

  "action": "write_tests",

  "decision": "Generated 10 of 12 designed test cases. Skipped 2 edge cases due to ambiguous test data in plan.",

  "outcome": "success",

  "durationMs": 22400,

  "tokenUsage": { "input": 2100, "output": 3200 },

  "metadata": {}

}

```



`logger.js` exports: `log(moduleId, entry)` — appends a line to the JSONL file.

Create the `output/decisions/` directory if it does not exist.



---



## llm.js — LLM client



Wraps `fetch` to the OpenAI-compatible `/v1/chat/completions` endpoint.



```js

// Interface

async function chat({ systemPrompt, userPrompt, temperature, maxTokens })

// Returns: { content: string, usage: { input_tokens, output_tokens }, durationMs }

```



- Use `config.llm.baseUrl`, `config.llm.apiKey`, `config.llm.model`

- Respect `config.pipeline.stageTimeoutMs` via `AbortController`

- On non-2xx response: throw a descriptive error including status code and body

- Never log the API key



---



## promptLoader.js



```js

// Loads a prompt template and interpolates {{variables}}

async function loadPrompt(name, variables = {})

// name: 'stageA', 'stageB', etc → reads prompts/{name}.md

// Replaces {{sourceCode}}, {{summary}}, {{testPlan}}, {{errors}} etc.

// Returns: string

```



---



## pipeline.js



Runs all 5 stages for one module. Signature:



```js

async function runModule(moduleDescriptor, slicePacket, options = {})

// options: { preflightPassed: boolean }

// Returns: ModuleResult { moduleId, status, summaryPath, testFilePath, errors }

```



Print human-readable progress to stdout at every stage transition:

```

[UserController] Stage A: Understanding code...        ✓ (8.1s)

[UserController] Stage B: Designing 12 test cases...   ✓ (6.2s)

[UserController] Stage C: Writing @SpringBootTest...   ✓ (22.4s)

[UserController] Stage D: Compiling (attempt 1/3)...   ✗ — 3 errors

[UserController] Stage D: Self-healing (attempt 2/3)... ✓ (7.3s)

[UserController] Stage E: Summarizing...               ✓ (1.2s)

[UserController] Done — 10/12 test cases, PASSED compilation

```



---



## run.js — CLI entry point



```

node run.js --module <ControllerName>   run one module

node run.js --all                       run planner then all modules sequentially

node run.js --plan                      run planner only, print manifest, exit

node run.js --preflight                 run pre-flight check only

```



On startup: load config, print `Model: {model} @ {baseUrl}` (mask API key).  

Run pre-flight compilation check before any modules.  

Exit code 0 if all modules pass, 1 if any fail.



---



## Fixture Spring Boot project (fixture/)



Build a realistic but minimal Spring Boot app that exercises the patterns that

matter. Use Spring Boot 3.x, Java 17, Maven.



**Endpoints to implement in `UserController`:**



| Method | Path | Description |

|--------|------|-------------|

| GET | /users | List all users |

| GET | /users/{id} | Get user by ID, 404 if not found |

| POST | /users | Create user, 409 if email duplicate |

| PUT | /users/{id} | Update user, 404 if not found |

| DELETE | /users/{id} | Delete user, 404 if not found |



**Key patterns to include (these are what the parser and prompt must handle):**



1. `UserService` as an interface + `UserServiceImpl implements UserService` — this

   exercises the interface indirection fix in `sliceBuilder.js`

2. `UserRepository extends JpaRepository<User, Long>` — standard Spring Data

3. Separate request/response DTOs (`CreateUserRequest`, `UpdateUserRequest`, `UserResponse`)

4. Proper HTTP status codes (201, 204, 404, 409) — not just 200 everywhere

5. `@Valid` on request bodies with at least one `@NotBlank` / `@Email` constraint

6. A custom exception (`UserNotFoundException`) that maps to 404 via `@ExceptionHandler`



**No Spring Security in the fixture** — keep it stateless for Phase 1. Auth

detection is implemented in the parser but the fixture doesn't need to exercise it.



**`src/test/resources/application-test.properties`** must be included in the

fixture with H2 in-memory config so generated tests compile cleanly:

```properties

spring.datasource.url=jdbc:h2:mem:testdb;DB_CLOSE_DELAY=-1

spring.datasource.driver-class-name=org.h2.Driver

spring.jpa.database-platform=org.hibernate.dialect.H2Dialect

spring.jpa.hibernate.ddl-auto=create-drop

```



---



## Prompt template guidelines



Each prompt in `prompts/` should:

- Start with a clear role statement ("You are a...")

- State the output format explicitly — always JSON (no markdown fences, no preamble)

- Include a concrete example of the expected output structure

- Instruct the model to return ONLY the JSON object, nothing else



Stage C prompt must additionally instruct:

- Never use `@MockBean` — this is a full integration test

- Always use `TestRestTemplate`, never `MockMvc`

- Every import must be fully qualified (no wildcard imports)

- The class must compile against Spring Boot 3.x / Java 17



---



## Error handling principles



- Every stage that calls the LLM wraps the call in try/catch

- On LLM error: log to decisions JSONL with `outcome: 'error'`, re-throw with

  context (`Error: Stage C LLM call failed for UserController: {original message}`)

- On JSON parse failure from LLM response: include the raw response in the error

  so it can be debugged

- `pipeline.js` catches per-stage errors and marks the module `FAILED_{STAGE}`

  rather than crashing the whole run

- `run.js` prints a final summary table of all modules and their status



---



## Dependencies (package.json)



```json

{

  "dependencies": {

    "commander": "^12.0.0"

  },

  "devDependencies": {

    "vitest": "^1.0.0"

  }

}

```



No HTTP library — use Node.js native `fetch` (available from Node 18+).  

No ORM or database — Phase 1 has no persistence beyond the file system.  

No build step — plain ES modules (`"type": "module"` in package.json).



---



## What NOT to build in Phase 1



- BullMQ, Redis, job queues — Phase 2

- React dashboard, Socket.io, WebSocket — Phase 2/3

- SQLite pipeline state persistence — Phase 2

- Parallel module execution — Phase 2

- HTML report generation — Phase 3

- Gradle support — not in scope yet

- Spring Security / JWT auth detection — parser should stub it but not need to handle it for the fixture



---



## Definition of done for Phase 1



Running `node run.js --module UserController` against the fixture project must:



1. Produce `output/decisions/UserController.jsonl` with one entry per stage

2. Produce `output/summaries/UserController-summary.json`

3. Place `UserControllerIntegrationTest.java` in the correct package under

   `fixture/src/test/java/`

4. The generated test file must pass `mvn test-compile` on the first or second

   attempt in the majority of runs

5. Print human-readable progress to stdout throughout



`node run.js --all` must run the planner and then process every discovered

controller sequentially, printing a final summary table.