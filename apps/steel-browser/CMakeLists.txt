cmake_minimum_required(VERSION 3.20)
project(steel_ava007_browser NONE)

find_package(Python3 COMPONENTS Interpreter REQUIRED)

set(STEEL_BIND_IP "127.0.0.1" CACHE STRING "Host bind IP for Steel API (3000) and CDP (9223)")
set(STEEL_DOMAIN "${STEEL_BIND_IP}:3000" CACHE STRING "DOMAIN returned by Steel in sessionViewerUrl/websocketUrl")
set(STEEL_USE_SSL "false" CACHE STRING "Set true behind HTTPS reverse proxy or tailscale serve")
set(CHROME_HEADLESS "true" CACHE STRING "Run Chromium headless (true/false)")

add_custom_target(verify-ui
  COMMAND "${Python3_EXECUTABLE}" "${CMAKE_CURRENT_SOURCE_DIR}/scripts/verify-extension.py"
  WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
  COMMENT "Verifying MV3 extension, DOM IDs, and Blink :has() guardrails"
  VERBATIM
)

add_custom_target(docker-build
  DEPENDS verify-ui
  COMMAND docker compose build
  WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
  COMMENT "Building steel-ava007:local image with baked MV3 extension"
  VERBATIM
)

add_custom_target(docker-up
  DEPENDS docker-build
  COMMAND "${CMAKE_COMMAND}" -E env
    "STEEL_BIND_IP=${STEEL_BIND_IP}"
    "STEEL_DOMAIN=${STEEL_DOMAIN}"
    "STEEL_USE_SSL=${STEEL_USE_SSL}"
    "STEEL_CDP_DOMAIN=${STEEL_BIND_IP}"
    "CHROME_HEADLESS=${CHROME_HEADLESS}"
    docker compose up -d
  WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
  COMMENT "Starting steel-ava007 container on ${STEEL_BIND_IP}:3000 (CDP :9223)"
  VERBATIM
)

add_custom_target(docker-verify
  COMMAND sh -c "curl -sf --max-time 5 http://${STEEL_BIND_IP}:9223/json/version && echo '' && curl -sf --max-time 5 http://${STEEL_BIND_IP}:3000/v1/sessions && echo ''"
  WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
  COMMENT "Checking live Steel API (3000) and CDP debugger (9223)"
  VERBATIM
)

add_custom_target(docker-session
  COMMAND sh -c "curl -sf -X POST http://${STEEL_BIND_IP}:3000/v1/sessions -H 'Content-Type: application/json' -d '{\"extensions\":[\"steel-custom-ui\"],\"persist\":true}' && echo ''"
  WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
  COMMENT "Creating persisted Steel session with steel-custom-ui loaded"
  VERBATIM
)

add_custom_target(docker-down
  COMMAND docker compose down
  WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
  COMMENT "Stopping steel-ava007 container"
  VERBATIM
)
