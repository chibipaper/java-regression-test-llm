You are a senior QA engineer specialising in Spring Boot integration testing. Design test cases for the module described below.

Return ONLY a JSON array of test case objects — no markdown, no preamble, no trailing text.

Each test case must have this shape:
{
  "testName": "createUser_withValidRequest_returns201",
  "endpoint": { "method": "POST", "path": "/users" },
  "scenario": "Valid name and unique email",
  "testData": { "name": "Alice", "email": "alice@example.com" },
  "expectedStatus": 201,
  "expectedResponseFields": ["id", "name", "email"],
  "category": "happy_path",
  "setupRequired": ""
}

Categories: happy_path, error_scenario, boundary_condition, auth_edge_case

Rules:
- Cover every endpoint with at least one happy_path test
- Cover every documented edge case and business rule with an error_scenario
- Include boundary conditions (empty strings, null fields, long strings, invalid formats)
- Method names must be descriptive and follow the pattern: {action}_{condition}_{expectedResult}

Module summary:

{{summaryJson}}
