# [1.21.0](https://github.com/auditmos/saas-on-cf/compare/v1.20.0...v1.21.0) (2026-12-22)

### Bug Fixes

* **user-application:** a failed loader shows the app's error screen in the page's place, on the server too ([#99](https://github.com/auditmos/saas-on-cf/issues/99)) ([4a30aae](https://github.com/auditmos/saas-on-cf/commit/4a30aae40b01f3bb09b254a98abad039fa290d20))
* **user-application:** an error directly under the root paints the theme background ([#99](https://github.com/auditmos/saas-on-cf/issues/99)) ([5dd7495](https://github.com/auditmos/saas-on-cf/commit/5dd7495feadc2164b067ebf993032b15e8da0cd7))
* **user-application:** dialog and sheet content sets the theme's text colour ([#98](https://github.com/auditmos/saas-on-cf/issues/98)) ([8861550](https://github.com/auditmos/saas-on-cf/commit/8861550e87013e213373393cfb940fda260d3937))
* **user-application:** the delete pages' paging row wraps on a phone ([#98](https://github.com/auditmos/saas-on-cf/issues/98)) ([5d85495](https://github.com/auditmos/saas-on-cf/commit/5d8549515de80c224c5f7492b0161e1c862a958a))
* **user-application:** the not-found page paints the theme background ([#99](https://github.com/auditmos/saas-on-cf/issues/99)) ([ea8a375](https://github.com/auditmos/saas-on-cf/commit/ea8a375ab3d6e2be12449af7a7af69ad07e6d5eb))

### Features

* pnpm dev runs both apps, also as the root bypass of dev:portless ([#99](https://github.com/auditmos/saas-on-cf/issues/99)) ([ba17844](https://github.com/auditmos/saas-on-cf/commit/ba17844bff5583c20cd3c8c65a4f3fe766dfb0ad))
* **user-application:** an emptied or out-of-range delete page steps to the last page ([#98](https://github.com/auditmos/saas-on-cf/issues/98)) ([ef1b83c](https://github.com/auditmos/saas-on-cf/commit/ef1b83c2a23a8016293efcc3a57476b004e165c4))
* **user-application:** page the delete pages, 10 clients a page, offset in the URL ([#98](https://github.com/auditmos/saas-on-cf/issues/98)) ([0c15bd5](https://github.com/auditmos/saas-on-cf/commit/0c15bd5bfff9a1372e56062ef24f99007d5eb90a))

# [1.20.0](https://github.com/auditmos/saas-on-cf/compare/v1.19.1...v1.20.0) (2026-12-22)

### Features

* **data-service:** dev CORS accepts https origins under .localhost ([#96](https://github.com/auditmos/saas-on-cf/issues/96)) ([4d604fc](https://github.com/auditmos/saas-on-cf/commit/4d604fc5fd2f19327a1ff7b34e3e7392e28a789a))
* **dev:** add the opt-in dev:portless script and name its hosts in init-project ([#96](https://github.com/auditmos/saas-on-cf/issues/96)) ([33565ae](https://github.com/auditmos/saas-on-cf/commit/33565ae3dbd590fa46e653a20c463e9b4b0ad887))
* **dev:** dev servers take their port and API URL from portless ([#96](https://github.com/auditmos/saas-on-cf/issues/96)) ([e957edf](https://github.com/auditmos/saas-on-cf/commit/e957edf10adc1d8dcb07dee82cdc220e047d9e0a))
* **dev:** local Workers take their URL, cookie domain and name from portless ([#96](https://github.com/auditmos/saas-on-cf/issues/96)) ([8af2ec8](https://github.com/auditmos/saas-on-cf/commit/8af2ec845480d5189e1c170075cb261c4893cf25))
* **dev:** the secrets check accepts the values portless replaces ([#96](https://github.com/auditmos/saas-on-cf/issues/96)) ([fbcf670](https://github.com/auditmos/saas-on-cf/commit/fbcf6707dbfd204f1e0be723b6bda371bc1522b1))

## [1.19.1](https://github.com/auditmos/saas-on-cf/compare/v1.19.0...v1.19.1) (2026-12-22)

### Bug Fixes

* **init-project:** keep the frontend config formatted once a domain is set ([41fce3d](https://github.com/auditmos/saas-on-cf/commit/41fce3ddded1773e9ae96e4934496ff79d26a7ef))

# [1.19.0](https://github.com/auditmos/saas-on-cf/compare/v1.18.6...v1.19.0) (2026-12-22)

### Features

* **deps:** Node 26, TypeScript 7, hono 5 and the other held-back majors ([c05a756](https://github.com/auditmos/saas-on-cf/commit/c05a75697376023abcd70375bc65c768c277d9e2)), references [#60](https://github.com/auditmos/saas-on-cf/issues/60)

## [1.18.6](https://github.com/auditmos/saas-on-cf/compare/v1.18.5...v1.18.6) (2026-12-22)


### Bug Fixes

* **auth:** throttle sign-in and sign-up at the edge ([c7e1e22](https://github.com/auditmos/saas-on-cf/commit/c7e1e22017b1dc473c7351a11f1b9ec01bc2abfb)), closes [#52](https://github.com/auditmos/saas-on-cf/issues/52)
* **rate-limit:** count an IPv6 caller by its /64 ([2418583](https://github.com/auditmos/saas-on-cf/commit/2418583b9bcdfb05b47ca22942eec8e08188fe18)), closes [#52](https://github.com/auditmos/saas-on-cf/issues/52)

## [1.18.5](https://github.com/auditmos/saas-on-cf/compare/v1.18.4...v1.18.5) (2026-12-22)


### Bug Fixes

* **init-project:** fit the next steps to a run that was given a domain ([8a704da](https://github.com/auditmos/saas-on-cf/commit/8a704dac42b8f225041c57e8df936a2865f2449f))

## [1.18.4](https://github.com/auditmos/saas-on-cf/compare/v1.18.3...v1.18.4) (2026-12-22)


### Bug Fixes

* **auth:** close the gaps a demo project made from the template found ([3ff733a](https://github.com/auditmos/saas-on-cf/commit/3ff733afd4e35d85bd22b257cc3669d6a41b3166))

## [1.18.3](https://github.com/auditmos/saas-on-cf/compare/v1.18.2...v1.18.3) (2026-12-17)


### Bug Fixes

* **data-ops:** a failed seed writes one redacted seed_failed line ([5c0f66f](https://github.com/auditmos/saas-on-cf/commit/5c0f66f5015226e0e3dd6411ab8cdfc13ac8cff6))
* **data-ops:** the logged error keeps its cause's name, message and code ([50b2c0a](https://github.com/auditmos/saas-on-cf/commit/50b2c0a8ac3c74c9eb7d777a70b4d8b8f2f33b53))
* **data-service:** a thrown non-Error's 500 carries the security and CORS headers ([5f74c9d](https://github.com/auditmos/saas-on-cf/commit/5f74c9dab85c20d1a2c0f6c2480d4a92755ff76f))
* the database health check logs its failure instead of swallowing it ([fe22dd0](https://github.com/auditmos/saas-on-cf/commit/fe22dd0a101e5831fa05ca56073ba953cae93afe))
* **user-application:** the throttled 429 carries the security headers ([30aa004](https://github.com/auditmos/saas-on-cf/commit/30aa00413149822d9b23e6fe9d5992ce38114ef7))

## [1.18.2](https://github.com/auditmos/saas-on-cf/compare/v1.18.1...v1.18.2) (2026-12-17)


### Bug Fixes

* an AppError whose status is not an integer from 400 to 599 is a logged 500 ([6889be4](https://github.com/auditmos/saas-on-cf/commit/6889be4c7ffed3e8601b64a9d894e0811ae100e2))
* **data-service:** a thrown value that is not an Error reaches onErrorHandler ([d1ed378](https://github.com/auditmos/saas-on-cf/commit/d1ed378e7e872033698fc643428d6a99f89a93dc))
* **user-application:** /api/health never answers the binding failure's message ([e66784a](https://github.com/auditmos/saas-on-cf/commit/e66784a0a650f245807aa3f7f0a03fd79520f050))
* **user-application:** a throttled server function answers with its request id ([4ec91c1](https://github.com/auditmos/saas-on-cf/commit/4ec91c12cff8e9c5b5d441e39a09c224463686fa))

## [1.18.1](https://github.com/auditmos/saas-on-cf/compare/v1.18.0...v1.18.1) (2026-12-17)


### Bug Fixes

* **data-ops:** Better Auth's log line names its error as logUnhandledError does ([477dc01](https://github.com/auditmos/saas-on-cf/commit/477dc0163726d0745a527db1d38c9604e3f1edf7))
* **data-service:** an HTTPException's prepared headers keep cookies, merge Vary and skip the old body's ([2f12094](https://github.com/auditmos/saas-on-cf/commit/2f120940485253b60244015e6c8d65500906fbbb))
* **user-application:** /api/auth/$ answers its 500 under the server functions' request id ([bebf399](https://github.com/auditmos/saas-on-cf/commit/bebf399068b99efbfaa362a8e1c57e1159d40bd3))

# [1.18.0](https://github.com/auditmos/saas-on-cf/compare/v1.17.0...v1.18.0) (2026-12-17)


### Bug Fixes

* **biome:** no-middleware-json-response says middleware throws an AppError or an HTTPException ([8933ece](https://github.com/auditmos/saas-on-cf/commit/8933ece16674a029958148ff4af781b2b8218284))
* **data-ops:** the log redacts DATABASE_HOST and each secret's encoded form, and names a subclass ([8681cbf](https://github.com/auditmos/saas-on-cf/commit/8681cbf2d20c5fc747d89db03ee06115fd964d65))
* **data-service:** an HTTPException's body follows the shared precedence ([c3adb11](https://github.com/auditmos/saas-on-cf/commit/c3adb11004c5a8afd46d3843b241e6bc08be1996))
* **data-service:** never log an AppError, whatever its status ([b24b1a8](https://github.com/auditmos/saas-on-cf/commit/b24b1a8948d2cfbe7eb1f28ba9dc3fcf1d427c86))
* **data-service:** the log's route is the endpoint when a * middleware throws ([de2fde4](https://github.com/auditmos/saas-on-cf/commit/de2fde45c684bc3d30ad245a2b3d20eeedc1b5ee))


### Features

* **user-application:** a server function's error carries the request's id to the browser ([abd1656](https://github.com/auditmos/saas-on-cf/commit/abd16565e95596e53b7678edc1b928cbc405a6ed))

# [1.17.0](https://github.com/auditmos/saas-on-cf/compare/v1.16.0...v1.17.0) (2026-12-17)


### Bug Fixes

* **biome:** [@ts-ignore](https://github.com/ts-ignore) fails lint ([#79](https://github.com/auditmos/saas-on-cf/issues/79)) ([955a98d](https://github.com/auditmos/saas-on-cf/commit/955a98d3a0c06e91f63c754f35910a9a9476c994))
* **scripts:** the Biome plugin probe writes outside the repository ([#91](https://github.com/auditmos/saas-on-cf/issues/91)) ([8e95f2e](https://github.com/auditmos/saas-on-cf/commit/8e95f2e5fbfba8074464f5dc499fb513a9f6d815))
* **user-application:** a failed sign-in leaves no unhandled promise rejection ([#93](https://github.com/auditmos/saas-on-cf/issues/93)) ([30a54f4](https://github.com/auditmos/saas-on-cf/commit/30a54f4e63771115639f0e1b895678ae0859e7a0))
* **user-application:** a failed sign-up or a rejected auth call shows its alert without an unhandled rejection ([#93](https://github.com/auditmos/saas-on-cf/issues/93)) ([8d190e5](https://github.com/auditmos/saas-on-cf/commit/8d190e5e7ac5a80bca837e9e626c6a03e4ae0b10))
* **user-application:** client tables and values stay inside their card at 320 px ([#92](https://github.com/auditmos/saas-on-cf/issues/92)) ([b261dc9](https://github.com/auditmos/saas-on-cf/commit/b261dc9d5680b6a69c661cc035244f477f059686))
* **user-application:** the pattern tab bar scrolls inside the page at 320 px ([#92](https://github.com/auditmos/saas-on-cf/issues/92)) ([d5a262e](https://github.com/auditmos/saas-on-cf/commit/d5a262ef9a6578d8c7c52abbfc1b176c782683ac))
* **user-application:** the root error page follows the app's theme ([#92](https://github.com/auditmos/saas-on-cf/issues/92)) ([8bbe68e](https://github.com/auditmos/saas-on-cf/commit/8bbe68e51966fe0673cd6dc24f1d4ed85410c020))
* **user-application:** the root error page paints its whole screen in the theme ([#92](https://github.com/auditmos/saas-on-cf/issues/92)) ([932ccf9](https://github.com/auditmos/saas-on-cf/commit/932ccf9d23e60483cb8ce16d41bbc4e688f2b365))


### Features

* **data-service:** refuse to start without BETTER_AUTH_SECRET or BETTER_AUTH_BASE_URL ([#90](https://github.com/auditmos/saas-on-cf/issues/90)) ([57480a2](https://github.com/auditmos/saas-on-cf/commit/57480a213ec2e6c9ecca58da518848c8162ded86))
* **data-service:** type BETTER_AUTH_SECRET and BETTER_AUTH_BASE_URL ([#90](https://github.com/auditmos/saas-on-cf/issues/90)) ([6577571](https://github.com/auditmos/saas-on-cf/commit/65775714ce8dc3996bb28bdfceaa718592a8789b))
* declare BETTER_AUTH_COOKIE_DOMAIN in both Workers; the log keeps it readable ([#90](https://github.com/auditmos/saas-on-cf/issues/90)) ([46a64b8](https://github.com/auditmos/saas-on-cf/commit/46a64b83b03ad3dd2352f4c706a3070ccfbc409c))

# [1.16.0](https://github.com/auditmos/saas-on-cf/compare/v1.15.0...v1.16.0) (2026-12-17)


### Bug Fixes

* **data-ops:** Better Auth logs one auth_log line without the query ([#88](https://github.com/auditmos/saas-on-cf/issues/88)) ([7fcca81](https://github.com/auditmos/saas-on-cf/commit/7fcca81f60db0e9aaf55c6255f9be1190559d586))
* **data-ops:** redact every character of overlapping secrets ([#81](https://github.com/auditmos/saas-on-cf/issues/81)) ([cb39c49](https://github.com/auditmos/saas-on-cf/commit/cb39c493e1689680e4f21b0955f66910c5cfdbeb))
* **data-ops:** the unhandled_error record holds no query parameter ([#88](https://github.com/auditmos/saas-on-cf/issues/88)) ([bd839ca](https://github.com/auditmos/saas-on-cf/commit/bd839ca4dde05f23f9e955b660ce88dc2e43b68b))
* **data-service:** a session lookup that throws answers the logged 500, not 401 ([#87](https://github.com/auditmos/saas-on-cf/issues/87)) ([478394f](https://github.com/auditmos/saas-on-cf/commit/478394f943c5eacb04e80860d4c62d05634af0fe))
* **data-service:** an unmatched route answers the contract's JSON 404 ([#82](https://github.com/auditmos/saas-on-cf/issues/82)) ([dcb13e1](https://github.com/auditmos/saas-on-cf/commit/dcb13e1806f71f44ce7bdc68e7d2b8e3d7cb831e))
* **user-application:** a failed client fetch on Read and Update is never final ([#85](https://github.com/auditmos/saas-on-cf/issues/85)) ([a81074b](https://github.com/auditmos/saas-on-cf/commit/a81074bb9c4d02015e5d0b5fa7df8d8868b5ddcf))
* **user-application:** a Read or Update page does not fetch a failed client again after a search ([#85](https://github.com/auditmos/saas-on-cf/issues/85)) ([f08eac2](https://github.com/auditmos/saas-on-cf/commit/f08eac26051c567289411017c3339378cb65eb79))
* **user-application:** dashboard snippets show the validators' parseInput ([#84](https://github.com/auditmos/saas-on-cf/issues/84)) ([38a2d39](https://github.com/auditmos/saas-on-cf/commit/38a2d39f13bd3dcf44d4d33f2e6423e816ac974d))
* **user-application:** sign-in and sign-up log no email or password with the database down ([#88](https://github.com/auditmos/saas-on-cf/issues/88)) ([c83928f](https://github.com/auditmos/saas-on-cf/commit/c83928f73ea6cf0009ed5130372d920bf66dfe5b))


### Features

* **user-application:** a client id is a UUID, checked by IdParamSchema before any query or request ([#85](https://github.com/auditmos/saas-on-cf/issues/85)) ([4cba012](https://github.com/auditmos/saas-on-cf/commit/4cba01298a6dc28cbfed9d4797520bd209f108ee))
* **user-application:** connect-src allows the data-service origin under the dev server ([#83](https://github.com/auditmos/saas-on-cf/issues/83)) ([3ea9602](https://github.com/auditmos/saas-on-cf/commit/3ea9602c3d95de623e787d4c5f88fb2cc5121723))
* **user-application:** FormInput ties its validator and server messages to the input ([#86](https://github.com/auditmos/saas-on-cf/issues/86)) ([dbe9a58](https://github.com/auditmos/saas-on-cf/commit/dbe9a584d72fb4225dfee08e7ac501b0d5fb696e))
* **user-application:** only a validator's ZodError is VALIDATION; any other is a logged 500 ([#84](https://github.com/auditmos/saas-on-cf/issues/84)) ([1e76c82](https://github.com/auditmos/saas-on-cf/commit/1e76c826ee9268845f2c06b0375f01dbd3937ad3))
* **user-application:** Read and Update pages show a failed client fetch in their alert ([#85](https://github.com/auditmos/saas-on-cf/issues/85)) ([212224f](https://github.com/auditmos/saas-on-cf/commit/212224fa8990485f44796b156cd6c3fb527b1600))
* **user-application:** sign-in and sign-up tie each validator message to its input ([#86](https://github.com/auditmos/saas-on-cf/issues/86)) ([82ac220](https://github.com/auditmos/saas-on-cf/commit/82ac2202a84122ad3a31ef5cf032d9e1e02446fe))
* **user-application:** the six create and update forms tie every message to its input ([#86](https://github.com/auditmos/saas-on-cf/issues/86)) ([a00d35c](https://github.com/auditmos/saas-on-cf/commit/a00d35c5dfcfb5cad75bc0ccdbaf3959cfd5f3a8))
* **user-application:** usePlacedError drops a field's server message once its input changes ([#86](https://github.com/auditmos/saas-on-cf/issues/86)) ([4c9f1b8](https://github.com/auditmos/saas-on-cf/commit/4c9f1b8b5d5c94839ad1f11068b3bd870af4235d))

# [1.15.0](https://github.com/auditmos/saas-on-cf/compare/v1.14.5...v1.15.0) (2026-12-16)


### Bug Fixes

* **data-ops:** logUnhandledError never throws, whatever was thrown ([#73](https://github.com/auditmos/saas-on-cf/issues/73)) ([ae09fa2](https://github.com/auditmos/saas-on-cf/commit/ae09fa2dcca3385656d2d59f9637b979818f0270))
* **data-ops:** redact DATA_SERVICE_API_TOKEN in the error log ([#76](https://github.com/auditmos/saas-on-cf/issues/76)) ([db9d03c](https://github.com/auditmos/saas-on-cf/commit/db9d03cdfab6f15724cbd082015b31fb7e2a57bb))
* **data-service:** a prepared response's X-Request-Id no longer replaces the request's ([#75](https://github.com/auditmos/saas-on-cf/issues/75)) ([9d3071f](https://github.com/auditmos/saas-on-cf/commit/9d3071ff7a5fd3a3e6db8fee799e113811f92afa))
* **user-application:** a failed load shows its request id in the catch boundary ([#77](https://github.com/auditmos/saas-on-cf/issues/77)) ([85f733f](https://github.com/auditmos/saas-on-cf/commit/85f733f179d9c5ac9627d130d66c841a22eef5ed))
* **user-application:** a message placed under its input is announced again ([#77](https://github.com/auditmos/saas-on-cf/issues/77)) ([30eddf7](https://github.com/auditmos/saas-on-cf/commit/30eddf747916089d2bd70224ac0a836138a5a257))
* **user-application:** dashboard snippets show the code they name ([#77](https://github.com/auditmos/saas-on-cf/issues/77)) ([e89a4db](https://github.com/auditmos/saas-on-cf/commit/e89a4db06315ddd0ec8d83df516b9f6ae85a07a6))
* **user-application:** every Key Code section matches the page it sits on ([#77](https://github.com/auditmos/saas-on-cf/issues/77)) ([cf9406d](https://github.com/auditmos/saas-on-cf/commit/cf9406d5adc3b2336e34bc2744b2973ae7c6cf13))


### Features

* **data-ops:** ErrorCode, codeForStatus, AppError, InvariantError, unwrap ([#73](https://github.com/auditmos/saas-on-cf/issues/73)) ([d9a035a](https://github.com/auditmos/saas-on-cf/commit/d9a035ae268623bf68596fe2fd093b3bed24f3b6)), closes [#72](https://github.com/auditmos/saas-on-cf/issues/72)
* **data-ops:** validationError maps a Zod failure to the VALIDATION body ([#74](https://github.com/auditmos/saas-on-cf/issues/74)) ([8d31bf1](https://github.com/auditmos/saas-on-cf/commit/8d31bf161302895fe3705d4a4da82a03e2fbfd63))
* **data-service:** one error renderer with the contract's codes ([#73](https://github.com/auditmos/saas-on-cf/issues/73)) ([9ba0d81](https://github.com/auditmos/saas-on-cf/commit/9ba0d814892b465745bdcd713e6a8aad8ffdfc91))
* **data-service:** request id from Hono's built-in requestId ([#75](https://github.com/auditmos/saas-on-cf/issues/75)) ([5365716](https://github.com/auditmos/saas-on-cf/commit/5365716e49709bcdfb5a24bbaf66ea22573880a9))
* **data-service:** validate answers a schema failure as 400 VALIDATION ([#74](https://github.com/auditmos/saas-on-cf/issues/74)) ([ce52291](https://github.com/auditmos/saas-on-cf/commit/ce522912699e019996d18b84fbb0b5c646d59e49))
* logUnhandledError in @repo/data-ops/errors logs one JSON string ([#73](https://github.com/auditmos/saas-on-cf/issues/73)) ([74daa50](https://github.com/auditmos/saas-on-cf/commit/74daa5023ccd864c873549b7371f3422adf43bc3))
* **user-application:** a binding call's ApiError reaches the browser whole ([#77](https://github.com/auditmos/saas-on-cf/issues/77)) ([0c0736b](https://github.com/auditmos/saas-on-cf/commit/0c0736be91dc6a1a364aea47d819fd221c2c7e71))
* **user-application:** ApiError and toApiError keep data-service's field and requestId ([#77](https://github.com/auditmos/saas-on-cf/issues/77)) ([e712682](https://github.com/auditmos/saas-on-cf/commit/e712682db173086dc501a4955c41721be6457999))
* **user-application:** appErrorAdapter carries AppError's code, status and field to the browser ([#76](https://github.com/auditmos/saas-on-cf/issues/76)) ([f2413fc](https://github.com/auditmos/saas-on-cf/commit/f2413fcba4bf6fda066a621fc3ac98461d410deb))
* **user-application:** create and update pages place errors under their input ([#77](https://github.com/auditmos/saas-on-cf/issues/77)) ([dbdff4d](https://github.com/auditmos/saas-on-cf/commit/dbdff4dd17e1b2bf147f12a0ecf966f79d1aa545))
* **user-application:** list, read and delete pages show the request id ([#77](https://github.com/auditmos/saas-on-cf/issues/77)) ([17ceb18](https://github.com/auditmos/saas-on-cf/commit/17ceb18d0e0842679cc7a6c55f42530923c1f85e))
* **user-application:** one AppError class and the contract's codes ([#76](https://github.com/auditmos/saas-on-cf/issues/76)) ([ee767dd](https://github.com/auditmos/saas-on-cf/commit/ee767dd7c123be8d57494058318a4bf640f39943))
* **user-application:** one placement rule for a failed request's message ([#77](https://github.com/auditmos/saas-on-cf/issues/77)) ([299ece1](https://github.com/auditmos/saas-on-cf/commit/299ece16e4fd7ae61a075318c941a124b31dbc38))
* **user-application:** serverFnErrors, the one error boundary of server functions ([#76](https://github.com/auditmos/saas-on-cf/issues/76)) ([de28e15](https://github.com/auditmos/saas-on-cf/commit/de28e15a7d015b942349285208d34d34a5ca36e1))
* **user-application:** the browser API client throws toApiError ([#77](https://github.com/auditmos/saas-on-cf/issues/77)) ([cecc334](https://github.com/auditmos/saas-on-cf/commit/cecc334b84d03b693205df8766e71574dff99f5c))

## [1.14.5](https://github.com/auditmos/saas-on-cf/compare/v1.14.4...v1.14.5) (2026-12-16)

## [1.14.4](https://github.com/auditmos/saas-on-cf/compare/v1.14.3...v1.14.4) (2026-12-16)


### Bug Fixes

* **data-service:** stop sending unexpected error messages to callers ([5997bd0](https://github.com/auditmos/saas-on-cf/commit/5997bd0ed7dc64a6d2493a136992297f9e2b90cb))
* **user-application:** show the error message data-service sends ([cacc1c3](https://github.com/auditmos/saas-on-cf/commit/cacc1c3dc195994570075acf581639bdb09eda67))

## [1.14.3](https://github.com/auditmos/saas-on-cf/compare/v1.14.2...v1.14.3) (2026-12-16)

## [1.14.2](https://github.com/auditmos/saas-on-cf/compare/v1.14.1...v1.14.2) (2026-11-24)


### Performance Improvements

* **user-application:** trim startup JS and reuse preloaded client lists ([7971d98](https://github.com/auditmos/saas-on-cf/commit/7971d98340cbfe36f757f1e3af3d2ea87c68666a))

## [1.14.1](https://github.com/auditmos/saas-on-cf/compare/v1.14.0...v1.14.1) (2026-11-24)


### Bug Fixes

* **scripts:** cap compatibility_date bumps at the local workerd ([8304522](https://github.com/auditmos/saas-on-cf/commit/830452235456dfe7d748d1534ef16b4434e1eef2)), closes [#68](https://github.com/auditmos/saas-on-cf/issues/68)
* **user-application:** pass request headers to Better Auth's getSession ([4a71e6b](https://github.com/auditmos/saas-on-cf/commit/4a71e6be263d79f4d17d27da012a6212e26a4cd8))
* **user-application:** send an unapproved account to /dashboard ([d807d91](https://github.com/auditmos/saas-on-cf/commit/d807d91f24f0709d4dde844798265c596e3a4094))

# [1.14.0](https://github.com/auditmos/saas-on-cf/compare/v1.13.2...v1.14.0) (2026-08-08)


### Features

* **deps:** report the updates the weekly bot is built to skip ([598c3e5](https://github.com/auditmos/saas-on-cf/commit/598c3e5c01f1acb23a91f2d4158b79b5309383cc)), closes [#60](https://github.com/auditmos/saas-on-cf/issues/60) [#48](https://github.com/auditmos/saas-on-cf/issues/48)

## [1.13.2](https://github.com/auditmos/saas-on-cf/compare/v1.13.1...v1.13.2) (2026-08-08)

## [1.13.1](https://github.com/auditmos/saas-on-cf/compare/v1.13.0...v1.13.1) (2026-08-08)


### Bug Fixes

* **deploy:** stop the frontend shipping wired to the dev backend ([6990d13](https://github.com/auditmos/saas-on-cf/commit/6990d13d0872d3c8642cb43ee6b1a0413e049d8b)), closes [#45](https://github.com/auditmos/saas-on-cf/issues/45)

# [1.13.0](https://github.com/auditmos/saas-on-cf/compare/v1.12.0...v1.13.0) (2026-08-08)


### Features

* **observability:** upload source maps so deployed traces name real code ([4380613](https://github.com/auditmos/saas-on-cf/commit/43806133b1f749401ac1b88605e4748e9a1a4530)), closes [#44](https://github.com/auditmos/saas-on-cf/issues/44)

# [1.12.0](https://github.com/auditmos/saas-on-cf/compare/v1.11.0...v1.12.0) (2026-08-08)


### Features

* **observability:** write unexpected failures to the log ([4c45857](https://github.com/auditmos/saas-on-cf/commit/4c458575f0752e2d7c9cf4a9f001ea3e37e9d646)), closes [#43](https://github.com/auditmos/saas-on-cf/issues/43)

# [1.11.0](https://github.com/auditmos/saas-on-cf/compare/v1.10.4...v1.11.0) (2026-08-07)


### Features

* **security:** own every rate limit in one policy module ([d001370](https://github.com/auditmos/saas-on-cf/commit/d0013706b1b65e40ee1537e4154230ef4f41b364)), closes [#42](https://github.com/auditmos/saas-on-cf/issues/42)

## [1.10.4](https://github.com/auditmos/saas-on-cf/compare/v1.10.3...v1.10.4) (2026-08-07)


### Bug Fixes

* **security:** require a session on client read endpoints ([2153e9f](https://github.com/auditmos/saas-on-cf/commit/2153e9f9c9a90e396c43ea5da023f367902a77f0)), closes [#40](https://github.com/auditmos/saas-on-cf/issues/40)

## [1.10.3](https://github.com/auditmos/saas-on-cf/compare/v1.10.2...v1.10.3) (2026-08-07)


### Bug Fixes

* **security:** guard the protected layout on the server ([ea3f584](https://github.com/auditmos/saas-on-cf/commit/ea3f584c3499c8940f59b66644949038b31d3ee2)), closes [#38](https://github.com/auditmos/saas-on-cf/issues/38) [#39](https://github.com/auditmos/saas-on-cf/issues/39)

## [1.10.2](https://github.com/auditmos/saas-on-cf/compare/v1.10.1...v1.10.2) (2026-08-07)


### Bug Fixes

* **security:** make server functions fail closed by default ([7bb5dc2](https://github.com/auditmos/saas-on-cf/commit/7bb5dc2e6014a5aafd63369554a3f329572bea96)), closes [#38](https://github.com/auditmos/saas-on-cf/issues/38)

## [1.10.1](https://github.com/auditmos/saas-on-cf/compare/v1.10.0...v1.10.1) (2026-07-22)


### Bug Fixes

* **data-ops:** set explicit rootDir for tsc-alias 1.9 ([b182d34](https://github.com/auditmos/saas-on-cf/commit/b182d3401b841ed886fc753c9441dc820753fb11))

# [1.10.0](https://github.com/auditmos/saas-on-cf/compare/v1.9.2...v1.10.0) (2026-05-25)


### Features

* **init-project:** wire wrangler route placeholders from prompts ([#26](https://github.com/auditmos/saas-on-cf/issues/26)) ([191f624](https://github.com/auditmos/saas-on-cf/commit/191f624a91f6175ce7cb753bf1c50d66b1347da9))

## [1.9.2](https://github.com/auditmos/saas-on-cf/compare/v1.9.1...v1.9.2) (2026-05-25)


### Bug Fixes

* **rate-limit:** drop from /health/ready, apply to /clients mutations ([#23](https://github.com/auditmos/saas-on-cf/issues/23)) ([48adf22](https://github.com/auditmos/saas-on-cf/commit/48adf222694fa0a30c68d615f9349077f2c65225))

## [1.9.1](https://github.com/auditmos/saas-on-cf/compare/v1.9.0...v1.9.1) (2026-05-25)


### Bug Fixes

* **config:** declare CLOUDFLARE_ENV in wrangler.jsonc vars per env block ([abf0a95](https://github.com/auditmos/saas-on-cf/commit/abf0a95cc6b5d62404dea00303e8298347967f4c))

# [1.9.0](https://github.com/auditmos/saas-on-cf/compare/v1.8.12...v1.9.0) (2026-05-25)


### Features

* **security:** add defense-in-depth headers to both Workers ([#20](https://github.com/auditmos/saas-on-cf/issues/20)) ([0fbb0e3](https://github.com/auditmos/saas-on-cf/commit/0fbb0e3f8581e5162ca2cb3345452dcfaecff095))

## [1.8.12](https://github.com/auditmos/saas-on-cf/compare/v1.8.11...v1.8.12) (2026-05-25)

## [1.8.11](https://github.com/auditmos/saas-on-cf/compare/v1.8.10...v1.8.11) (2026-05-25)


### Bug Fixes

* **security:** validate x-request-id to prevent log injection ([#18](https://github.com/auditmos/saas-on-cf/issues/18)) ([456d460](https://github.com/auditmos/saas-on-cf/commit/456d460331ba6567e348a9c28e86c3c6aca0d068))

## [1.8.10](https://github.com/auditmos/saas-on-cf/compare/v1.8.9...v1.8.10) (2026-05-25)


### Performance Improvements

* **cors:** cache cors() factory per env + drop stale :5173 origins ([14bcac6](https://github.com/auditmos/saas-on-cf/commit/14bcac6989debb6c845459a2cfd18bedb3aff40c)), closes [#17](https://github.com/auditmos/saas-on-cf/issues/17)

## [1.8.9](https://github.com/auditmos/saas-on-cf/compare/v1.8.8...v1.8.9) (2026-05-25)


### Bug Fixes

* **security:** replace Math.random() with crypto in example workflow ([85cdea7](https://github.com/auditmos/saas-on-cf/commit/85cdea76a4e84fa4036ff3013906dc0f28dcb4d7)), closes [#16](https://github.com/auditmos/saas-on-cf/issues/16)

## [1.8.8](https://github.com/auditmos/saas-on-cf/compare/v1.8.7...v1.8.8) (2026-05-25)


### Bug Fixes

* **auth:** forward all HTTP methods to Better Auth via ANY handler ([391eaaa](https://github.com/auditmos/saas-on-cf/commit/391eaaa5488e7ea7c7236c9e4a9df453f3b78a5a)), closes [#15](https://github.com/auditmos/saas-on-cf/issues/15)

## [1.8.7](https://github.com/auditmos/saas-on-cf/compare/v1.8.6...v1.8.7) (2026-05-25)


### Bug Fixes

* **auth:** make setAuth idempotent to avoid per-request reinit ([5dabd20](https://github.com/auditmos/saas-on-cf/commit/5dabd20c6a3f367c1ac9b359f23d5200bbcae56e))

## [1.8.6](https://github.com/auditmos/saas-on-cf/compare/v1.8.5...v1.8.6) (2026-05-25)


### Bug Fixes

* **workers:** add explicit observability sampling rates and shape test ([c25c55f](https://github.com/auditmos/saas-on-cf/commit/c25c55fea3a4d9a02f668f98a9fada0bf93b4833)), closes [#13](https://github.com/auditmos/saas-on-cf/issues/13)

## [1.8.5](https://github.com/auditmos/saas-on-cf/compare/v1.8.4...v1.8.5) (2026-05-25)


### Bug Fixes

* **workers:** bump stale compatibility_date and add freshness test ([031b4c3](https://github.com/auditmos/saas-on-cf/commit/031b4c312f10926ca9cd83a50f8d5c8ef1f34f6f)), closes [#12](https://github.com/auditmos/saas-on-cf/issues/12)

## [1.8.4](https://github.com/auditmos/saas-on-cf/compare/v1.8.3...v1.8.4) (2026-05-25)


### Bug Fixes

* **types:** correct service-bindings typo and type implicit-any payloads ([d67c799](https://github.com/auditmos/saas-on-cf/commit/d67c799d4d4beb2773ed6fe390d37a5911d62b9d)), closes [#11](https://github.com/auditmos/saas-on-cf/issues/11)

## [1.8.3](https://github.com/auditmos/saas-on-cf/compare/v1.8.2...v1.8.3) (2026-05-24)


### Bug Fixes

* **security:** stop shipping data-service bearer to browser ([#10](https://github.com/auditmos/saas-on-cf/issues/10)) ([c3ed908](https://github.com/auditmos/saas-on-cf/commit/c3ed9088bd8d7ee1caf0987fe00635df9e7c196b))

## [1.8.2](https://github.com/auditmos/saas-on-cf/compare/v1.8.1...v1.8.2) (2026-05-24)


### Bug Fixes

* **security:** replace module-level rate limiter with platform ratelimit binding ([5a0976e](https://github.com/auditmos/saas-on-cf/commit/5a0976e0af37a7be960a8d3d7c556bac8af66095)), closes [#9](https://github.com/auditmos/saas-on-cf/issues/9)

## [1.8.1](https://github.com/auditmos/saas-on-cf/compare/v1.8.0...v1.8.1) (2026-05-05)

# [1.8.0](https://github.com/auditmos/saas-on-cf/compare/v1.7.0...v1.8.0) (2026-05-05)


### Features

* CI/CD pipeline + test-harness (back-port from pi-web) ([560e66e](https://github.com/auditmos/saas-on-cf/commit/560e66ec8054fae8fd2d914a480a0b09b3045340))

# [1.7.0](https://github.com/auditmos/saas-on-cf/compare/v1.6.0...v1.7.0) (2026-03-16)


### Features

* add brainstormer plugin as submodule with skill symlinks ([7780a7a](https://github.com/auditmos/saas-on-cf/commit/7780a7a894744b3d301c4f503de1e18684afb34a))

# [1.6.0](https://github.com/auditmos/saas-on-cf/compare/v1.5.0...v1.6.0) (2026-03-16)


### Features

* adopt AGENTS.md convention with CLAUDE.md symlinks and add llms.txt ([fcb6dca](https://github.com/auditmos/saas-on-cf/commit/fcb6dca4e98d4f7b45ea54b5423d092028be3034))

# [1.5.0](https://github.com/auditmos/saas-on-cf/compare/v1.4.0...v1.5.0) (2026-03-16)


### Features

* expand bug fix workflow to full TDD cycle in rules ([8ca5d0e](https://github.com/auditmos/saas-on-cf/commit/8ca5d0ecc4d10d86321b8566b4afa22f754dd569))

# [1.4.0](https://github.com/auditmos/saas-on-cf/compare/v1.3.0...v1.4.0) (2026-03-16)


### Features

* add vitest test infrastructure and Claude Code hooks ([136b624](https://github.com/auditmos/saas-on-cf/commit/136b6247f2ea1a6900c5bd9c5345dee79bf1759d))

# [1.3.0](https://github.com/auditmos/saas-on-cf/compare/v1.2.0...v1.3.0) (2026-03-15)


### Features

* update dependencies, fix better-auth 1.5.5 type break ([6366f79](https://github.com/auditmos/saas-on-cf/commit/6366f7906f3879a171d5ff25a5ec95b24c993506))

# [1.2.0](https://github.com/auditmos/saas-on-cf/compare/v1.1.0...v1.2.0) (2026-03-15)


### Features

* add taze for dependency update checking ([57c243c](https://github.com/auditmos/saas-on-cf/commit/57c243c79a6e680efb6c99fc79b4d161535a944c))

# [1.1.0](https://github.com/auditmos/saas-on-cf/compare/v1.0.0...v1.1.0) (2026-03-15)


### Features

* add knip and remove unused code/dependencies ([c00825f](https://github.com/auditmos/saas-on-cf/commit/c00825fe92a6c8e6102403cfff37357a2a6953a3))

# 1.0.0 (2026-03-15)


### Features

* add semantic-release and fix all lint/type errors ([a288e57](https://github.com/auditmos/saas-on-cf/commit/a288e57b2dfdfdbc3452b6f3de1f07feb8033dac))
