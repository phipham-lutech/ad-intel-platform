// Generated from Backend/contracts/openapi.yaml by `pnpm api:gen`. Do not edit by hand.
/* eslint-disable max-lines, max-len -- generated contract types mirror the whole API and its descriptions */
export interface paths {
  "/ad-accounts": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Ad Accounts discovered by credentials
    get: operations["listAdAccounts"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/ad-accounts/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    // Track or untrack an Ad Account
    patch: operations["updateAdAccount"];
    trace?: never;
  };
  "/ad-accounts/summary": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // How many Ad Accounts exist, by platform status and tracking state
    get: operations["getAdAccountSummary"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/ad-accounts/tracking": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Track or untrack every Ad Account matching a filter
    post: operations["trackAdAccounts"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/adjust-mappings": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // App and OS to Adjust app token
    get: operations["listAdjustMappings"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/adjust-mappings/{app_id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    // Set the Adjust app token of an App
    put: operations["updateAdjustMapping"];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/adjust-mappings/sync": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Find the Adjust app token of every App without one, by Store ID and by Campaign ID
    post: operations["syncAdjustMappings"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/ai-purpose-settings": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Model, effort and fallback per AI purpose, with the known models
    get: operations["getAiPurposeSettings"];
    // Set or reset the model of the listed AI purposes
    put: operations["updateAiPurposeSettings"];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api-keys": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Cost Export API keys
    get: operations["listApiKeys"];
    put?: never;
    // Create an API key; the secret is returned once (step-up)
    post: operations["createApiKey"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/api-keys/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    // Revoke an API key (step-up)
    delete: operations["revokeApiKey"];
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/apps": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Apps in the user's App Scope
    get: operations["listApps"];
    put?: never;
    // Register an App
    post: operations["createApp"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/apps/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    // Update an App
    put: operations["updateApp"];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/apps/{id}/creative-cost": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Which kinds of Creative of an App get cheaper installs, by the numbers of one Ad Platform
    get: operations["getCreativeCost"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/apps/{id}/revenue-settings": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // How the App's IAP and Subscription Revenue becomes counted money
    get: operations["getAppRevenueSettings"];
    // Replace the App's revenue settings and store fee schedule
    put: operations["replaceAppRevenueSettings"];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/apps/{id}/winning-pattern": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Creative Attribute values the Top Creatives of an App share more often than all its Creatives
    get: operations["getWinningPattern"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/audit": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Audit log
    get: operations["listAuditLog"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/auth/2fa/disable": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Disable TOTP
    post: operations["disableTwoFactor"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/auth/2fa/setup": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Start TOTP enrolment
    post: operations["setupTwoFactor"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/auth/2fa/verify": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Confirm TOTP enrolment and receive recovery codes
    post: operations["verifyTwoFactor"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/auth/avatar": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    // Choose own preset avatar, or null for initials
    put: operations["setAvatar"];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/auth/login": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Log in with email and password
    post: operations["login"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/auth/logout": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // End the current session
    post: operations["logout"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/auth/me": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Current user and CSRF token
    get: operations["getMe"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/auth/password": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Change own password
    post: operations["changePassword"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/auth/step-up": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Re-authenticate for sensitive actions (10 minutes)
    post: operations["stepUp"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/campaigns": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Campaigns
    get: operations["listCampaigns"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/campaigns/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Campaign with Gate, Score, Cohort curve and Velocity
    get: operations["getCampaign"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/campaigns/{id}/app": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    // Assign an App to an Unmapped Campaign
    put: operations["assignCampaignApp"];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/campaigns/{id}/countries": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Campaign figures per country
    get: operations["getCampaignCountries"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/campaigns/{id}/daily": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Campaign figures per day with revenue D0 and Dn by stream
    get: operations["getCampaignDaily"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/creative-attributes/performance": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Spend, ROAS and the other figures summed per Creative Attribute value
    get: operations["getAttributePerformance"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/creatives": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Creatives
    get: operations["listCreatives"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/creatives/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Creative with Attributes, Platform Media and Evaluations
    get: operations["getCreative"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/creatives/{id}/attributes": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    // Set manual Creative Attributes
    put: operations["updateCreativeAttributes"];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/creatives/{id}/daily": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Creative figures per day; revenue stays pending while Adjust has no Creative level
    get: operations["getCreativeDaily"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/creatives/{id}/split": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Move Platform Media to a new Creative
    post: operations["splitCreative"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/creatives/merge": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Merge Creatives into one Creative Identity
    post: operations["mergeCreatives"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/creatives/summary": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Counts over every Creative with Delivery in the range
    get: operations["getCreativeSummary"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/credentials": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Credentials
    get: operations["listCredentials"];
    put?: never;
    // Validate with the platform, encrypt and store (step-up)
    post: operations["createCredential"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/credentials/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    // Replace a credential secret (step-up)
    put: operations["replaceCredential"];
    post?: never;
    // Delete a credential; its Ad Accounts and their history stay (step-up)
    delete: operations["deleteCredential"];
    options?: never;
    head?: never;
    // Turn a credential off or on again; its secret and Ad Accounts stay
    patch: operations["updateCredential"];
    trace?: never;
  };
  "/data-health/alerts": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Alerts
    get: operations["listDataHealthAlerts"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/data-health/anomaly-holds": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Anomaly Holds
    get: operations["listAnomalyHolds"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/data-health/anomaly-holds/{id}/release": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Release an Anomaly Hold
    post: operations["releaseAnomalyHold"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/data-health/freshness": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Newest successful delivery hour and sync time per tracked Ad Account
    get: operations["listFreshness"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/data-health/gaps": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Missing or retrying hours
    get: operations["listGaps"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/data-health/keys": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Status and recent request counts of every platform and AI key
    get: operations["listKeyUsage"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/data-health/keys/{id}/requests": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Requests sent with one key, per day
    get: operations["getKeyRequestDays"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/data-health/reconcile": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Run the reconciliation now
    post: operations["runReconciliation"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/data-health/reconciliation": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Last reconciliation run and suspect hours
    get: operations["getReconciliationSummary"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/data-health/summary": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Open count of every alert kind
    get: operations["getDataHealthSummary"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/data-health/sync-hours": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Pull the picked hours again now
    post: operations["syncHours"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/formula-versions": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Formula Versions
    get: operations["listFormulaVersions"];
    put?: never;
    // Create a draft Formula Version
    post: operations["createFormulaVersion"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/formula-versions/{id}/activate": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Activate a draft Formula Version (step-up)
    post: operations["activateFormulaVersion"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/fx-rates": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // FX Rates per day
    get: operations["listFxRates"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/fx-rates/{date}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    // Override the FX Rate of a day (step-up)
    put: operations["overrideFxRate"];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/insights": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Insights
    get: operations["listInsights"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/insights/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    // Confirm or retire an Insight
    patch: operations["reviewInsight"];
    trace?: never;
  };
  "/lift": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Lift per Attribute value
    get: operations["listLift"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/llm-keys": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // AI keys in the pool
    get: operations["listLlmKeys"];
    put?: never;
    // Check the key with the provider, encrypt and add it to the pool (step-up)
    post: operations["createLlmKey"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/llm-keys/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    // Remove a key from the pool; its call history stays (step-up)
    delete: operations["deleteLlmKey"];
    options?: never;
    head?: never;
    // Rename, change model or limits, turn a key on or off
    patch: operations["updateLlmKey"];
    trace?: never;
  };
  "/llm-keys/{id}/secret": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    // Replace the secret of a key; the key is active again (step-up)
    put: operations["replaceLlmKeySecret"];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/llm-keys/{id}/test": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Call the provider with the stored secret and record the result
    post: operations["testLlmKey"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/llm-keys/test-draft": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Try a key that is not saved yet; nothing is stored (step-up)
    post: operations["testLlmKeyDraft"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/naming-conventions": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Naming Convention versions
    get: operations["listNamingConventions"];
    put?: never;
    // Create a new Naming Convention version
    post: operations["createNamingConvention"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/naming-conventions/{id}/preview": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Parse a sample name with a convention
    post: operations["previewNamingConvention"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/overview": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // KPIs and daily series
    get: operations["getOverview"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/permissions": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Permission catalog declared in code
    get: operations["listPermissions"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/recommendations": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    // Request a verified Recommendation for an Evaluation
    post: operations["requestRecommendation"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/recommendations/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    // Accept or reject a Recommendation
    patch: operations["decideRecommendation"];
    trace?: never;
  };
  "/roles": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Roles
    get: operations["listRoles"];
    put?: never;
    // Create a Role (step-up)
    post: operations["createRole"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/roles/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    // Update a Role (step-up)
    put: operations["updateRole"];
    post?: never;
    // Delete a Role that no User holds (step-up)
    delete: operations["deleteRole"];
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/settings/security": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Security settings
    get: operations["getSecuritySettings"];
    // Update security settings (step-up)
    put: operations["updateSecuritySettings"];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/teams": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Teams; a Leader gets only the ones they lead
    get: operations["listTeams"];
    put?: never;
    // Create a Team (step-up)
    post: operations["createTeam"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/teams/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    // Replace the name, Leaders and members of a Team (step-up)
    put: operations["updateTeam"];
    post?: never;
    // Delete a Team and keep its Users (step-up)
    delete: operations["deleteTeam"];
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/unmapped-campaigns": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Campaigns without an App that had Delivery in the last 90 days, the most Spend first
    get: operations["listUnmappedCampaigns"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/users": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Users
    get: operations["listUsers"];
    put?: never;
    // Create a User (step-up)
    post: operations["createUser"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/users/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    // Delete a User and free the email (step-up)
    delete: operations["deleteUser"];
    options?: never;
    head?: never;
    // Update a User (step-up)
    patch: operations["updateUser"];
    trace?: never;
  };
  "/users/{id}/app-scope": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    // Set the App Scope of a User (step-up)
    put: operations["updateUserAppScope"];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/users/{id}/overrides": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    // Current Permission grants and revokes of a User
    get: operations["getUserOverrides"];
    // Grant or revoke Permissions per User (step-up)
    put: operations["updateUserOverrides"];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
}
export type webhooks = Record<string, never>;
export interface components {
  schemas: {
    AdAccount: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      credential_id: string | null;
      // @example VND
      currency: string;
      // @example act_1234567890
      external_id: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example true
      is_tracked: boolean;
      // Format: date-time
      // @example null
      last_seen_spend_at: string | null;
      // @example LT Games VN 01
      name: string;
      // @example meta
      platform: string;
      // @description What the platform says about the account, read when its credential is created or rotated and every 6 hours after that. An inactive account (disabled, suspended, closed or no longer listed) is not scheduled even when is_tracked is true.
      // @example active
      // @enum {string}
      platform_status: "active" | "inactive" | "unknown";
      // @example META_ACCOUNT_STATUS_2
      platform_status_reason: string | null;
      // Format: date-time
      // @example null
      status_checked_at: string | null;
      // @example Asia/Ho_Chi_Minh
      timezone: string;
    };
    AdAccountBulkTrack: {
      // @description Only accounts in this tracking state, as in the list filter
      current_is_tracked?: boolean;
      // @description The tracking state to set
      // @example true
      is_tracked: boolean;
      // @example google
      platform?: string;
      // @description Same search as the list
      q?: string;
    };
    AdAccountBulkTrackResult: {
      // @description Accounts whose tracking state changed
      // @example 12
      updated: number;
    };
    AdAccountPage: {
      items: components["schemas"]["AdAccount"][];
      // @example null
      next_cursor: string | null;
      // @description Accounts matching the filter, across all pages
      // @example 42
      total: number;
    };
    AdAccountSummary: {
      // @description The platform reports the account active
      // @example 45
      active: number;
      // @description The platform reports the account inactive
      // @example 12
      inactive: number;
      // @description Every Ad Account; list filters do not apply
      // @example 60
      total: number;
      // @description Accounts with is_tracked true, whatever their platform status
      // @example 38
      tracked: number;
      // @description No status read from the platform yet
      // @example 3
      unknown: number;
    };
    AdAccountUpdate: {
      // @example true
      is_tracked: boolean;
    };
    AdjustMapping: {
      // @example a1b2c3d4e5f6
      adjust_app_token: string | null;
      // @example auto
      adjust_token_source: components["schemas"]["AdjustTokenSource"] | null;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      app_id: string;
      // @example Bubble Shooter
      app_name: string;
      // @example android
      os: components["schemas"]["Os"];
    };
    AdjustMappingInput: {
      // @example a1b2c3d4e5f6
      adjust_app_token: string;
    };
    AdjustMappingList: {
      items: components["schemas"]["AdjustMapping"][];
    };
    AdjustTokenCandidate: {
      // @example Bubble Shooter
      adjust_app_name: string;
      // @example a1b2c3d4e5f6
      adjust_app_token: string;
      // @description Campaigns of the App this Adjust app counted installs for in the last 365 days
      // @example 22
      campaign_count: number;
      // @description Installs of those Campaigns
      // @example 8599
      install_count: number;
      // @description Adjust lists this app under the Store ID and OS of the App
      same_store_id: boolean;
    };
    AdjustTokenMatch: {
      // @example Bubble Shooter
      adjust_app_name: string;
      // @example a1b2c3d4e5f6
      adjust_app_token: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      app_id: string;
      // @example Bubble Shooter
      app_name: string;
      // @description Campaigns of the App this Adjust app counted installs for in the last 365 days
      // @example 22
      campaign_count: number;
      // @description Installs of those Campaigns
      // @example 8599
      install_count: number;
      // @example android
      os: components["schemas"]["Os"];
      // @description Adjust lists this app under the Store ID and OS of the App
      same_store_id: boolean;
    };
    // @enum {string}
    AdjustTokenSource: "auto" | "manual";
    AdjustTokenSync: {
      matched: components["schemas"]["AdjustTokenMatch"][];
      unmatched: components["schemas"]["AdjustUnmatchedApp"][];
    };
    AdjustUnmatchedApp: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      app_id: string;
      // @example Bubble Shooter
      app_name: string;
      candidates: components["schemas"]["AdjustTokenCandidate"][];
      // @example android
      os: components["schemas"]["Os"];
      // @description Store ID: the Google Play package on Android, the App Store number on iOS
      // @example com.lutech.bubbleshooter
      store_id: string;
    };
    // @description Explain an Evaluation, draft Insights or label Creatives
    // @enum {string}
    AiPurpose: "EVALUATION_EXPLAIN" | "INSIGHT_DRAFT" | "CREATIVE_ATTRIBUTES";
    AiPurposeSetting: {
      // @description Daily spend limit in USD; null = not set, AI calls of the purpose are refused
      // @example 5
      daily_budget_usd: string | null;
      // @description Anthropic output_config.effort; only when provider or fallback_provider is anthropic
      // @example low
      effort: components["schemas"]["LlmEffort"] | null;
      // @example gemini-2.5-flash
      fallback_model: string | null;
      // @example anthropic
      fallback_provider: components["schemas"]["LlmProvider"] | null;
      // @example claude-sonnet-5-5
      model: string | null;
      // @description null resets the purpose to the built-in routing
      // @example anthropic
      provider: components["schemas"]["LlmProvider"] | null;
      // @description Explain an Evaluation, draft Insights or label Creatives
      purpose: components["schemas"]["AiPurpose"];
      // Format: date-time
      // @example null
      updated_at: string | null;
    };
    AiPurposeSettingInput: {
      // @description Daily USD limit. Omit to keep it, null to remove it; without one the purpose cannot spend
      // @example 5
      daily_budget_usd?: string | null;
      // @description Anthropic output_config.effort; only when provider or fallback_provider is anthropic
      // @example low
      effort: components["schemas"]["LlmEffort"] | null;
      // @example gemini-2.5-flash
      fallback_model: string | null;
      // @example anthropic
      fallback_provider: components["schemas"]["LlmProvider"] | null;
      // @example claude-sonnet-5-5
      model: string | null;
      // @description null resets the purpose to the built-in routing
      // @example anthropic
      provider: components["schemas"]["LlmProvider"] | null;
      // @description Explain an Evaluation, draft Insights or label Creatives
      purpose: components["schemas"]["AiPurpose"];
    };
    AiPurposeSettings: {
      // @description One row per purpose, provider null = built-in routing
      items: components["schemas"]["AiPurposeSetting"][];
      // @description Known models and their price; another id is allowed and priced like the most expensive one
      models: components["schemas"]["LlmModelOption"][];
    };
    AiPurposeSettingsInput: {
      items: components["schemas"]["AiPurposeSettingInput"][];
    };
    AnomalyHold: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      ad_account_id: string;
      // @example 640.0000
      baseline: string;
      // Format: date-time
      // @example 2026-12-13T09:15:00+07:00
      created_at: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example 5120.0000
      observed: string;
      // @example meta
      platform: string;
      // Format: date
      // @example 2026-12-12
      reporting_date: string;
      // @example 9
      reporting_hour: number;
      // Format: uuid
      // @example null
      resolved_by: string | null;
      // @example SPEND_SPIKE
      rule: string;
      // @example open
      status: components["schemas"]["AnomalyHoldStatus"];
    };
    AnomalyHoldPage: {
      items: components["schemas"]["AnomalyHold"][];
      // @example null
      next_cursor: string | null;
    };
    // @enum {string}
    AnomalyHoldStatus: "open" | "released";
    ApiKey: {
      // Format: date-time
      // @example 2026-12-13T09:15:00+07:00
      created_at: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // Format: date-time
      // @example null
      last_used_at: string | null;
      // @example Finance cost sync
      name: string;
      // @example aik_7f3a
      prefix: string;
      // Format: date-time
      // @example null
      revoked_at: string | null;
      // @example [
      //       "export_cost"
      //     ]
      scopes: string[];
    };
    ApiKeyCreate: {
      // @example Finance cost sync
      name: string;
      // @example [
      //       "export_cost"
      //     ]
      scopes: components["schemas"]["ApiKeyScope"][];
    };
    ApiKeyCreated: {
      // Format: date-time
      // @example 2026-12-13T09:15:00+07:00
      created_at: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // Format: date-time
      // @example null
      last_used_at: string | null;
      // @example Finance cost sync
      name: string;
      // @example aik_7f3a
      prefix: string;
      // Format: date-time
      // @example null
      revoked_at: string | null;
      // @example [
      //       "export_cost"
      //     ]
      scopes: string[];
      // @description Shown only once
      // @example aik_7f3a.9d2c4b1e8f7a6b5c
      secret: string;
    };
    ApiKeyList: {
      items: components["schemas"]["ApiKey"][];
    };
    // @enum {string}
    ApiKeyScope: "export_cost";
    App: {
      ad_accounts: components["schemas"]["AppAdAccount"][];
      // @example a1b2c3d4e5f6
      adjust_app_token: string | null;
      // @example auto
      adjust_token_source: components["schemas"]["AdjustTokenSource"] | null;
      // @description Campaigns mapped to the App
      // @example 24
      campaign_count: number;
      // @example d7
      cohort_primary_age: components["schemas"]["CohortAge"];
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example iaa
      monetization: components["schemas"]["Monetization"] | null;
      // @example Bubble Shooter
      name: string;
      // @example android
      os: components["schemas"]["Os"];
      // @description Store ID: the Google Play package on Android, the App Store number on iOS
      // @example com.lutech.bubbleshooter
      store_id: string;
    };
    AppAdAccount: {
      // @description Campaigns of the App in this Ad Account
      // @example 12
      campaign_count: number;
      // @example act_1234567890
      external_id: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example true
      is_tracked: boolean;
      // @example LT Games VN 01
      name: string;
      // @example meta
      platform: string;
    };
    AppInput: {
      // @example d7
      cohort_primary_age?: components["schemas"]["CohortAge"];
      // @example iaa
      monetization: components["schemas"]["Monetization"];
      // @example Bubble Shooter
      name: string;
      // @example android
      os: components["schemas"]["Os"];
      // @description Store ID: the Google Play package on Android, the App Store number on iOS
      // @example com.lutech.bubbleshooter
      store_id: string;
    };
    // @enum {string}
    AppMappingSource: "platform" | "manual";
    AppPage: {
      items: components["schemas"]["App"][];
      // @example null
      next_cursor: string | null;
    };
    AppScope: {
      // @description True when the user sees every App
      // @example false
      all: boolean;
      // @example [
      //       "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
      //     ]
      app_ids: string[];
    };
    AttributeAssignment: {
      // @example hook_type
      attribute: string;
      // @example question
      value: string;
    };
    // @description What an ai value was read from; thumbnail values are capped at 0.5. null for other sources
    // @enum {string}
    AttributeBasis: "video_facts" | "thumbnail" | "text";
    AttributeEvidence: {
      // @description Moment of the fact in milliseconds from the start of the video; null when it has none
      // @example 400
      at_ms: number | null;
      // @description Words copied from the facts
      // @example Sudden slap between two men
      quote: string;
    };
    AttributeFigures: {
      // @description Attributed Installs of the Creatives with Cohort rows
      attributed_installs: components["schemas"]["Metric"];
      // @description Spend of the Creatives with Cohort rows over their Attributed Installs
      cpi: components["schemas"]["Metric"];
      cpm: components["schemas"]["Metric"];
      // @description Distinct Creatives with Delivery in the group
      // @example 5
      creatives: number;
      // @description Link clicks over impressions, 0..1
      ctr: components["schemas"]["Metric"];
      // @description Hook views over impressions of the video Creatives in percent; null unless one platform is chosen
      hook_rate: components["schemas"]["Metric"] | null;
      // @example 300000
      impressions: number;
      ipm: components["schemas"]["Metric"];
      // @description Counted Revenue at cohort_age over the Spend of the Creatives with Cohort rows; 1.0 is 100%
      roas: components["schemas"]["Metric"];
      // @description Spend with Cohort rows over all Spend of the group, 0..1: how much of the Spend ROAS covers
      roas_coverage: components["schemas"]["Metric"];
      // @description Spend of the group over the Spend of the scope, 0..1; null when the scope spent nothing
      // @example 0.6
      spend_share: string | null;
      // @example 900
      spend_usd: string;
    };
    AttributePerformance: {
      // @description Per Attribute, values by Spend; the rows of one Attribute add up to total
      items: components["schemas"]["AttributePerformanceRow"][];
      scope: components["schemas"]["AttributePerformanceScope"];
      total: components["schemas"]["AttributeFigures"];
    };
    AttributePerformanceRow: {
      // @example hook_type
      attribute: string;
      // @description Attributed Installs of the Creatives with Cohort rows
      attributed_installs: components["schemas"]["Metric"];
      // @description Spend of the Creatives with Cohort rows over their Attributed Installs
      cpi: components["schemas"]["Metric"];
      cpm: components["schemas"]["Metric"];
      // @description Distinct Creatives with Delivery in the group
      // @example 5
      creatives: number;
      // @description Link clicks over impressions, 0..1
      ctr: components["schemas"]["Metric"];
      // @description Hook views over impressions of the video Creatives in percent; null unless one platform is chosen
      hook_rate: components["schemas"]["Metric"] | null;
      // @example 300000
      impressions: number;
      ipm: components["schemas"]["Metric"];
      // @description Counted Revenue at cohort_age over the Spend of the Creatives with Cohort rows; 1.0 is 100%
      roas: components["schemas"]["Metric"];
      // @description Spend with Cohort rows over all Spend of the group, 0..1: how much of the Spend ROAS covers
      roas_coverage: components["schemas"]["Metric"];
      // @description Spend of the group over the Spend of the scope, 0..1; null when the scope spent nothing
      // @example 0.6
      spend_share: string | null;
      // @example 900
      spend_usd: string;
      // @description Catalog slug, a hook_seconds band (0-1 to 5+) or unknown when no value is trusted
      // @example cliffhanger
      value: string;
    };
    AttributePerformanceScope: {
      // Format: uuid
      // @example null
      app_id: string | null;
      // @example null
      attribute: string | null;
      // @example d7
      cohort_age: components["schemas"]["CohortAge"];
      // Format: date
      // @example 2026-11-18
      from: string;
      // @example android
      os: components["schemas"]["Os"] | null;
      // @example meta
      platform: string | null;
      // Format: date
      // @example 2026-12-17
      to: string;
    };
    // @enum {string}
    AttributeSource: "manual" | "enrichment" | "naming" | "ai";
    AttributeValue: {
      // @example hook_type
      attribute: string;
      // @example 0.950
      confidence: string;
      // @example naming
      source: components["schemas"]["AttributeSource"];
      // @example question
      value: string;
    };
    AuditEntry: {
      // @example PUT /api/v1/users/{id}/overrides
      action: string;
      // @example admin@lutech.vn
      actor_email: string | null;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      actor_id: string | null;
      // @example {
      //       "grant": [
      //         "insights.review"
      //       ]
      //     }
      after: {
        [key: string]: unknown;
      } | null;
      // @example {
      //       "grant": []
      //     }
      before: {
        [key: string]: unknown;
      } | null;
      // Format: date-time
      // @example 2026-12-13T09:15:00+07:00
      created_at: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example users.update
      permission: string;
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      target_id: string | null;
    };
    AuditLogPage: {
      items: components["schemas"]["AuditEntry"][];
      // @example null
      next_cursor: string | null;
    };
    CampaignAppAssignment: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      app_id: string;
    };
    CampaignAppMapping: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      app_id: string;
      // @example manual
      app_mapping_source: components["schemas"]["AppMappingSource"];
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      campaign_id: string;
    };
    CampaignDetail: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      ad_account_id: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      app_id: string | null;
      // @example Bubble Shooter
      app_name: string | null;
      cohort_curve: components["schemas"]["CohortPoint"][];
      cpi: components["schemas"]["Metric"];
      creatives: components["schemas"]["CreativeRow"][];
      evaluation: components["schemas"]["EvaluationSummary"] | null;
      // @example 120210000000000042
      external_id: string;
      gates: components["schemas"]["GateResult"][];
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example candidate
      label: components["schemas"]["Label"] | null;
      latest_recommendation: components["schemas"]["RecommendationRef"] | null;
      // @example BS_AND_VN_AEO_1212
      name: string;
      // @description 0-100, how worth it is to add budget. Null when there is no score.
      // @example 68.50
      opportunity: string | null;
      // @example android
      os: components["schemas"]["Os"];
      // @example meta
      platform: string;
      // @example false
      platform_only: boolean;
      roas_d7: components["schemas"]["Metric"];
      // @example 74.20
      score: string | null;
      // @example 3120.4500
      spend: string;
      // @example ACTIVE
      status: string;
      velocity: components["schemas"]["VelocityPoint"][];
    };
    CampaignPage: {
      items: components["schemas"]["CampaignRow"][];
      // @example null
      next_cursor: string | null;
    };
    CampaignRow: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      app_id: string | null;
      // @example Bubble Shooter
      app_name: string | null;
      cpi: components["schemas"]["Metric"];
      gates: components["schemas"]["GateResult"][];
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example candidate
      label: components["schemas"]["Label"] | null;
      // @example BS_AND_VN_AEO_1212
      name: string;
      // @description 0-100, how worth it is to add budget. Null when there is no score.
      // @example 68.50
      opportunity: string | null;
      // @example android
      os: components["schemas"]["Os"];
      // @example meta
      platform: string;
      // @example false
      platform_only: boolean;
      roas_d7: components["schemas"]["Metric"];
      // @example 74.20
      score: string | null;
      // @example 3120.4500
      spend: string;
    };
    // @enum {string}
    CampaignSort: "spend" | "cpi" | "roas_d7" | "score" | "opportunity" | "name";
    ChangePasswordRequest: {
      // Format: password
      // @example old password
      current_password: string;
      // Format: password
      // @example a much longer new password
      new_password: string;
    };
    // @enum {string}
    CohortAge: "d0" | "d1" | "d3" | "d7" | "d14" | "d30";
    CohortAgeRevenue: {
      // @example d3
      age: components["schemas"]["CohortAge"];
      // @description Install days of the range that have reached the age with complete revenue; revenue sums these only
      // @example 11
      install_days: number;
      // @description USD; ad + iap + sub = counted (ADR 0012)
      revenue: components["schemas"]["RevenueSplit"];
    };
    CohortPoint: {
      // @example d7
      age: components["schemas"]["CohortAge"];
      ltv: components["schemas"]["Metric"];
      roas: components["schemas"]["Metric"];
    };
    CountryFigures: {
      cpi: components["schemas"]["Metric"];
      cpm: components["schemas"]["Metric"];
      // @description Link clicks over impressions, 0..1
      ctr: components["schemas"]["Metric"];
      impressions: components["schemas"]["Metric"];
      // @description Attributed Installs from Adjust
      installs: components["schemas"]["Metric"];
      link_clicks: components["schemas"]["Metric"];
      // @description Installs the Ad Platform reports (click-through + view-through)
      platform_installs: components["schemas"]["Metric"];
      // @description Cohort revenue at d0. USD; ad + iap + sub = counted (ADR 0012)
      revenue_d0: components["schemas"]["RevenueSplit"];
      // @description Oldest Cohort Age reached with data per install day. USD; ad + iap + sub = counted (ADR 0012)
      revenue_dn: components["schemas"]["RevenueSplit"];
      // @description Counted revenue of the stream over the Spend of the same install days; 1.0 is 100%
      roas_d0: components["schemas"]["RevenueSplit"];
      // @description Counted revenue of the stream over the Spend of the same install days; 1.0 is 100%
      roas_dn: components["schemas"]["RevenueSplit"];
      // @description USD over the days delivery_coverage counts as pulled. Pending, never zero, when none is
      spend: components["schemas"]["Metric"];
    };
    CountryReport: {
      // @description The days Spend, CPM, CTR, CPI and ROAS stand on; Installs and revenue cover the whole range
      delivery_coverage: components["schemas"]["DeliveryCoverage"];
      freshness: components["schemas"]["DataFreshness"];
      // Format: date
      // @example 2026-11-17
      from: string;
      // @description Highest Spend first
      rows: components["schemas"]["CountryRow"][];
      // Format: date
      // @example 2026-12-16
      to: string;
      // @description Totals over the country tables; may differ slightly from the DailyReport
      totals: components["schemas"]["CountryFigures"];
    };
    CountryRow: {
      // @description ISO 3166-1 alpha-2; ZZ is unknown
      // @example VN
      country_code: string;
      cpi: components["schemas"]["Metric"];
      cpm: components["schemas"]["Metric"];
      // @description Link clicks over impressions, 0..1
      ctr: components["schemas"]["Metric"];
      impressions: components["schemas"]["Metric"];
      // @description Attributed Installs from Adjust
      installs: components["schemas"]["Metric"];
      link_clicks: components["schemas"]["Metric"];
      // @description Installs the Ad Platform reports (click-through + view-through)
      platform_installs: components["schemas"]["Metric"];
      // @description Cohort revenue at d0. USD; ad + iap + sub = counted (ADR 0012)
      revenue_d0: components["schemas"]["RevenueSplit"];
      // @description Oldest Cohort Age reached with data per install day. USD; ad + iap + sub = counted (ADR 0012)
      revenue_dn: components["schemas"]["RevenueSplit"];
      // @description Counted revenue of the stream over the Spend of the same install days; 1.0 is 100%
      roas_d0: components["schemas"]["RevenueSplit"];
      // @description Counted revenue of the stream over the Spend of the same install days; 1.0 is 100%
      roas_dn: components["schemas"]["RevenueSplit"];
      // @description USD over the days delivery_coverage counts as pulled. Pending, never zero, when none is
      spend: components["schemas"]["Metric"];
    };
    CreativeAd: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      campaign_id: string;
      // @example BS_AND_VN_AEO_1212
      campaign_name: string;
      // @example 120210000000000077
      external_id: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example UGC hook question 9x16 v2 - ad 1
      name: string;
      // @example 60.2500
      spend: string;
      // @example ACTIVE
      status: string;
    };
    CreativeAiAnalysis: {
      // Format: date-time
      // @example 2026-12-15T06:08:58.320Z
      analyzed_at: string;
      // @description null when the AI run of the analysis is no longer recorded
      // @example gpt-5-mini
      model: string | null;
      // @description What the analysis recorded, as stored
      // @example {
      //       "prompt_version": "attrs-v2",
      //       "applied_count": 2,
      //       "queued_count": 1,
      //       "discarded_count": 1
      //     }
      raw: {
        [key: string]: unknown;
      };
      // @description At most two Vietnamese sentences the model wrote about the creative; null before prompt attrs-v2
      // @example Nữ chính bị tát giữa tiệc cưới, rồi tổng tài xuất hiện.
      summary: string | null;
    };
    CreativeAttributesUpdate: {
      // @description Manual values; they win over every other Attribute Source
      attributes: components["schemas"]["AttributeAssignment"][];
    };
    CreativeCampaign: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      app_id: string;
      // @example Bubble Shooter
      app_name: string | null;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      impressions: components["schemas"]["Metric"];
      // @example BS_AND_VN_AEO_1212
      name: string;
      // @example android
      os: components["schemas"]["Os"];
      // @example meta
      platform: string;
      // @example 120.5000
      spend: string;
      // @example ACTIVE
      status: string;
    };
    CreativeCost: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      app_id: string;
      coverage: components["schemas"]["CreativeCostCoverage"][];
      // @description The Creatives with the lowest CPI
      creatives: components["schemas"]["CreativeCostItem"][];
      // Format: date
      // @example 2026-12-18
      from: string;
      // @description Kinds of Creative, cheaper ones first
      groups: components["schemas"]["CreativeCostGroup"][];
      // @description Creatives a kind needs before it gets a verdict
      // @example 5
      min_creatives: number;
      // @example 20
      min_spend: string;
      // @description The Ad Platform compared; null when the App has no Spend in the range
      // @example meta
      platform: string | null;
      // @description Ad Platforms with Spend, most first
      platforms: components["schemas"]["CreativeCostPlatform"][];
      // Format: date
      // @example 2026-12-31
      to: string;
      total: components["schemas"]["CreativeCostTotal"];
    };
    CreativeCostCoverage: {
      // @example hook_type
      attribute: string;
      // @description Compared Creatives with a trusted value
      // @example 31
      labelled: number;
    };
    CreativeCostGroup: {
      // @example hook_type
      attribute: string;
      // @description Creatives of the kind with a CPI below the App's
      // @example 7
      cheaper: number;
      // @example 9
      creatives: number;
      platform_cpi: components["schemas"]["Metric"];
      platform_installs: components["schemas"]["Metric"];
      // @example 0.700029
      ratio: string | null;
      // @description The cheapest of the kind, at most 3
      samples: components["schemas"]["CreativeCostItem"][];
      // @example 1210
      spend_usd: string;
      // @description Catalog slug or a hook_seconds band (0-1 to 5+)
      // @example asmr
      value: string;
      // @description cheaper: ratio <= 0.9 and at least half of the Creatives below the App's CPI; pricier: ratio >= 1.1 and at least half not below it, or Spend without an install; too_few: fewer Creatives than min_creatives
      // @example cheaper
      verdict: components["schemas"]["CreativeCostVerdict"];
    };
    CreativeCostItem: {
      // @example Battery_Emoji_ASMR_9x16_v3
      display_name: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      platform_cpi: components["schemas"]["Metric"];
      platform_installs: components["schemas"]["Metric"];
      // @example 420.5
      spend_usd: string;
      // Format: uri
      // @description null when no thumbnail URL of the Creative still works
      // @example https://cdn.example.com/thumbs/battery.jpg
      thumbnail_url: string | null;
    };
    CreativeCostPlatform: {
      // @example meta
      platform: string;
      // @example 5230
      spend_usd: string;
    };
    CreativeCostTotal: {
      // @description Creatives with Spend at or above min_spend
      // @example 46
      compared: number;
      // @description Creatives with Delivery
      // @example 148
      creatives: number;
      // @description spend_usd / platform_installs, the level every kind and Creative is compared with
      platform_cpi: components["schemas"]["Metric"];
      // @description Installs the Ad Platform reports, not Adjust
      platform_installs: components["schemas"]["Metric"];
      // @example 5230
      spend_usd: string;
    };
    // @description cheaper: ratio <= 0.9 and at least half of the Creatives below the App's CPI; pricier: ratio >= 1.1 and at least half not below it, or Spend without an install; too_few: fewer Creatives than min_creatives
    // @enum {string}
    CreativeCostVerdict: "cheaper" | "similar" | "pricier" | "too_few";
    CreativeDetail: {
      // @description At most 200, highest Spend in the range first
      ads: components["schemas"]["CreativeAd"][];
      ai_analysis: components["schemas"]["CreativeAiAnalysis"] | null;
      attributes: components["schemas"]["CreativeDetailAttribute"][];
      // @description Campaigns with Delivery of this Creative in the range
      // @example 3
      campaign_count: number;
      // @description Highest Spend in the range first
      campaigns: components["schemas"]["CreativeCampaign"][];
      cohort_curve: components["schemas"]["CohortPoint"][];
      cpm: components["schemas"]["Metric"];
      // @description Link clicks over impressions, 0..1
      ctr: components["schemas"]["Metric"];
      // @description Totals over the from/to range of the request
      delivery: components["schemas"]["DailyFigures"];
      // @example UGC hook question 9x16 v2
      display_name: string;
      // @description One per Ad Platform and OS
      evaluations: components["schemas"]["EvaluationSummary"][];
      // Format: date
      // @description First day with Delivery ever, not bound to the range
      // @example 2026-10-15
      first_delivery_date: string | null;
      // @description Hook views over impressions in percent (24.5 = 24.5%). Not pending and null without video
      hook_rate: components["schemas"]["Metric"];
      // @description Per Ad Platform Hook Rate, only for a multi-platform Creative (its hook_rate is then null)
      hook_rate_by_platform?: components["schemas"]["PlatformHookRate"][];
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      impressions: components["schemas"]["Metric"];
      ipm: components["schemas"]["Metric"];
      // @example video
      kind: components["schemas"]["MediaKind"];
      // @example candidate
      label: components["schemas"]["Label"] | null;
      // Format: date
      // @description Last day with Delivery ever, not bound to the range
      // @example 2026-12-16
      last_delivery_date: string | null;
      // Format: date-time
      // @example null
      last_synced_at: string | null;
      latest_recommendation: components["schemas"]["RecommendationRef"] | null;
      // @description Spend over the installs the Ad Platform reports
      platform_cpi: components["schemas"]["Metric"];
      // @description Installs the Ad Platform reports (click-through + view-through)
      platform_installs: components["schemas"]["Metric"];
      // @description Newest first, by the time the system first saw the media
      platform_media: components["schemas"]["PlatformMedia"][];
      // @example true
      platform_only: boolean;
      // @example [
      //       "meta",
      //       "tiktok"
      //     ]
      platforms: string[];
      // Format: uri
      // @description The Ad Platform's preview page of an Ad that shows this Creative: a page to open, not a media file
      // @example https://fb.me/example-preview
      preview_url: string | null;
      // @example 68.00
      score: string | null;
      // @example 842.1000
      spend: string;
      // Format: uri
      // @example https://cdn.example.com/thumbs/ugc-q.jpg
      thumbnail_url: string | null;
      velocity: components["schemas"]["VelocityPoint"][];
    };
    CreativeDetailAttribute: {
      // @example hook_type
      attribute: string;
      // @description What an ai value was read from; thumbnail values are capped at 0.5. null for other sources
      // @example video_facts
      basis: components["schemas"]["AttributeBasis"] | null;
      // @example 0.950
      confidence: string;
      // @description What the ai value was based on, in video order; null for every other source
      evidence: components["schemas"]["AttributeEvidence"][] | null;
      // @example naming
      source: components["schemas"]["AttributeSource"];
      // @example question
      value: string;
    };
    // @enum {string}
    CreativeLinkSource: "enrichment" | "phash" | "manual";
    CreativeMergeRequest: {
      // @example [
      //       "9b0d1c3e-8f6a-4d2b-b1c4-7e5f3a2d1c0b"
      //     ]
      source_ids: string[];
      // Format: uuid
      // @description Creative that is kept
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      target_id: string;
    };
    CreativePage: {
      items: components["schemas"]["CreativeRow"][];
      // @example null
      next_cursor: string | null;
    };
    CreativeRow: {
      attributes: components["schemas"]["AttributeValue"][];
      // @description Campaigns with Delivery of this Creative in the range
      // @example 3
      campaign_count: number;
      cpm: components["schemas"]["Metric"];
      // @description Link clicks over impressions, 0..1
      ctr: components["schemas"]["Metric"];
      // @example UGC hook question 9x16 v2
      display_name: string;
      // Format: date
      // @description First day with Delivery ever, not bound to the range
      // @example 2026-10-15
      first_delivery_date: string | null;
      // @description Hook views over impressions in percent (24.5 = 24.5%). Not pending and null without video
      hook_rate: components["schemas"]["Metric"];
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      impressions: components["schemas"]["Metric"];
      ipm: components["schemas"]["Metric"];
      // @example video
      kind: components["schemas"]["MediaKind"];
      // @example candidate
      label: components["schemas"]["Label"] | null;
      // Format: date
      // @description Last day with Delivery ever, not bound to the range
      // @example 2026-12-16
      last_delivery_date: string | null;
      // @description Spend over the installs the Ad Platform reports
      platform_cpi: components["schemas"]["Metric"];
      // @description Installs the Ad Platform reports (click-through + view-through)
      platform_installs: components["schemas"]["Metric"];
      // @example true
      platform_only: boolean;
      // @example [
      //       "meta",
      //       "tiktok"
      //     ]
      platforms: string[];
      // @example 68.00
      score: string | null;
      // @example 842.1000
      spend: string;
      // Format: uri
      // @example https://cdn.example.com/thumbs/ugc-q.jpg
      thumbnail_url: string | null;
    };
    // @enum {string}
    CreativeSort: "spend" | "ipm" | "hook_rate" | "score" | "name";
    CreativeSplitRequest: {
      // @description Platform Media moved to a new Creative
      // @example [
      //       "6a1f2e3d-4c5b-4a69-8877-665544332211"
      //     ]
      platform_media_ids: string[];
    };
    CreativeSummary: {
      // @description Creatives with Delivery in the range, each counted once over its Ad Platforms and Apps
      // @example 6885
      creatives: number;
      // Format: date
      // @description Last day in the range with Delivery
      // @example 2026-12-12
      latest_delivery_date: string | null;
      // @description Those delivered by two or more Campaigns in the range, over all Ad Platforms of the filter
      // @example 2523
      multi_campaign: number;
      // @description Those with an Attribute whose effective source is AI
      // @example 412
      with_ai_attributes: number;
    };
    Credential: {
      // Format: date-time
      // @example 2026-12-13T09:15:00+07:00
      created_at: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example system_user_token
      kind: string;
      // @example Meta system user
      label: string;
      // Format: date-time
      // @example null
      last_error_at: string | null;
      // @description Platform error code when status=error
      // @example null
      last_error_code: string | null;
      // @example meta
      provider: components["schemas"]["CredentialProvider"];
      // Format: date-time
      // @example null
      rotated_at: string | null;
      // @example active
      status: components["schemas"]["CredentialStatus"];
    };
    CredentialInput: {
      // @example system_user_token
      kind: string;
      // @example Meta system user
      label: string;
      // @example meta
      provider: components["schemas"]["CredentialProvider"];
      // @description Write-only secret fields; never returned
      // @example {
      //       "access_token": "EAAB..."
      //     }
      secret: {
        [key: string]: string;
      };
    };
    CredentialList: {
      items: components["schemas"]["Credential"][];
    };
    // @enum {string}
    CredentialProvider:
      "meta" | "google" | "tiktok" | "adjust" | "ads_management" | "anthropic" | "gemini" | "gemini_gateway" | "openai";
    // @description Only an admin can turn a credential off or on; error is set by the system
    // @enum {string}
    CredentialSettableStatus: "active" | "disabled";
    // @enum {string}
    CredentialStatus: "active" | "error" | "disabled";
    CredentialUpdate: {
      // @description Only an admin can turn a credential off or on; error is set by the system
      // @example disabled
      status: components["schemas"]["CredentialSettableStatus"];
    };
    CurrentUser: {
      app_scope: components["schemas"]["AppScope"];
      // @description Id of a preset avatar, <theme>-<name>; null shows the initials
      // @example animal-fox
      avatar: string | null;
      // @example Minh Anh
      display_name: string;
      // Format: email
      // @example analyst@lutech.vn
      email: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example [
      //       "overview.view",
      //       "campaigns.view",
      //       "creatives.view"
      //     ]
      permissions: string[];
      // @description Whom holders manage. system: everybody, with every Permission and App. branch: everybody but system. leader: members of the Teams they lead. member: nobody.
      // @example member
      role_level: components["schemas"]["RoleLevel"];
      // @example [
      //       "analyst"
      //     ]
      roles: string[];
      // Format: date-time
      // @example null
      step_up_expires_at: string | null;
      // @example false
      two_factor_enabled: boolean;
      // @description Role or system flag forces 2FA for this user
      // @example false
      two_factor_required: boolean;
    };
    DailyFigures: {
      cpc: components["schemas"]["Metric"];
      cpi: components["schemas"]["Metric"];
      cpm: components["schemas"]["Metric"];
      // @description Link clicks over impressions, 0..1
      ctr: components["schemas"]["Metric"];
      // @description The Cohort Age revenue_dn of this day was read at; null on totals and when no age has data
      // @example d7
      dn_age: components["schemas"]["CohortAge"] | null;
      // @description Hook views over impressions, 0..1. Not pending and null for a Creative without video
      hook_rate: components["schemas"]["Metric"];
      impressions: components["schemas"]["Metric"];
      // @description Attributed Installs from Adjust
      installs: components["schemas"]["Metric"];
      ipm: components["schemas"]["Metric"];
      link_clicks: components["schemas"]["Metric"];
      // @description Spend over the installs the Ad Platform reports
      platform_cpi: components["schemas"]["Metric"];
      // @description Installs the Ad Platform reports (click-through + view-through)
      platform_installs: components["schemas"]["Metric"];
      // @description Cohort revenue at d0. USD; ad + iap + sub = counted (ADR 0012)
      revenue_d0: components["schemas"]["RevenueSplit"];
      // @description Oldest Cohort Age reached with data per install day. USD; ad + iap + sub = counted (ADR 0012)
      revenue_dn: components["schemas"]["RevenueSplit"];
      // @description Counted revenue of the stream over the Spend of the same install days; 1.0 is 100%
      roas_d0: components["schemas"]["RevenueSplit"];
      // @description Counted revenue of the stream over the Spend of the same install days; 1.0 is 100%
      roas_dn: components["schemas"]["RevenueSplit"];
      // @example 320.4500
      spend: string;
    };
    DailyReport: {
      // @description Revenue of the range at each Cohort Age, youngest first; an age no install day has reached is absent
      cohort_ages: components["schemas"]["CohortAgeRevenue"][];
      // @description Every day with Delivery in the range, oldest first
      days: components["schemas"]["DailyRow"][];
      freshness: components["schemas"]["DataFreshness"];
      // Format: date
      // @example 2026-11-17
      from: string;
      // Format: date
      // @example 2026-12-16
      to: string;
      totals: components["schemas"]["DailyFigures"];
    };
    DailyRow: {
      cpc: components["schemas"]["Metric"];
      cpi: components["schemas"]["Metric"];
      cpm: components["schemas"]["Metric"];
      // @description Link clicks over impressions, 0..1
      ctr: components["schemas"]["Metric"];
      // Format: date
      // @example 2026-12-12
      date: string;
      // @description The Cohort Age revenue_dn of this day was read at; null on totals and when no age has data
      // @example d7
      dn_age: components["schemas"]["CohortAge"] | null;
      // @description Hook views over impressions, 0..1. Not pending and null for a Creative without video
      hook_rate: components["schemas"]["Metric"];
      impressions: components["schemas"]["Metric"];
      // @description Attributed Installs from Adjust
      installs: components["schemas"]["Metric"];
      ipm: components["schemas"]["Metric"];
      link_clicks: components["schemas"]["Metric"];
      // @description Spend over the installs the Ad Platform reports
      platform_cpi: components["schemas"]["Metric"];
      // @description Installs the Ad Platform reports (click-through + view-through)
      platform_installs: components["schemas"]["Metric"];
      // @description Cohort revenue at d0. USD; ad + iap + sub = counted (ADR 0012)
      revenue_d0: components["schemas"]["RevenueSplit"];
      // @description Oldest Cohort Age reached with data per install day. USD; ad + iap + sub = counted (ADR 0012)
      revenue_dn: components["schemas"]["RevenueSplit"];
      // @description Counted revenue of the stream over the Spend of the same install days; 1.0 is 100%
      roas_d0: components["schemas"]["RevenueSplit"];
      // @description Counted revenue of the stream over the Spend of the same install days; 1.0 is 100%
      roas_dn: components["schemas"]["RevenueSplit"];
      // @example 320.4500
      spend: string;
    };
    DataFreshness: {
      // Format: date-time
      // @example null
      cohort_synced_at: string | null;
      // Format: date-time
      // @example null
      delivery_synced_at: string | null;
    };
    DataHealthAlert: {
      // Format: date-time
      // @example 2026-12-13T09:15:00+07:00
      created_at: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example unmapped_campaign
      kind: components["schemas"]["DataHealthAlertKind"];
      // @example {
      //       "campaign_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
      //     }
      ref: {
        [key: string]: unknown;
      };
      // @example open
      status: components["schemas"]["DataHealthAlertStatus"];
    };
    // @enum {string}
    DataHealthAlertKind:
      | "gap"
      | "anomaly"
      | "orphan_campaign"
      | "untracked_account"
      | "unmapped_campaign"
      | "enrichment_down"
      | "fx_provisional"
      | "app_mapping_conflict"
      | "credential_error"
      | "ai_key_error";
    DataHealthAlertPage: {
      items: components["schemas"]["DataHealthAlert"][];
      // @example null
      next_cursor: string | null;
    };
    // @enum {string}
    DataHealthAlertStatus: "open" | "resolved";
    DataHealthSummary: {
      counts: components["schemas"]["DataHealthSummaryCounts"];
    };
    DataHealthSummaryCounts: {
      // @example 0
      ai_key_error: number;
      // @example 0
      anomaly: number;
      // @example 0
      app_mapping_conflict: number;
      // @example 0
      credential_error: number;
      // @example 0
      enrichment_down: number;
      // @example 0
      fx_provisional: number;
      // @example 20
      gap: number;
      // @example 1419
      orphan_campaign: number;
      // @example 581
      unmapped_campaign: number;
      // @example 0
      untracked_account: number;
    };
    DeliveryCoverage: {
      // @description Days of the range with Delivery or Cohorts of the Campaign
      active_days: number;
      // @description Why no pull will bring the missing days: the Ad Account is not tracked, its credential is not active, or the Ad Platform reports it inactive
      // @enum {string|null}
      blocked_by: "untracked" | "credential" | "inactive" | null;
      // @description The active days whose by-country Delivery has not been pulled, oldest first
      // @example [
      //       "2026-12-15"
      //     ]
      missing_days: string[];
    };
    ErrorResponse: {
      // @example VALIDATION_FAILED
      code: string;
      // @description Values interpolated by the Frontend i18n message for this code
      // @example {
      //       "field": "email"
      //     }
      params?: {
        [key: string]: unknown;
      };
    };
    // @enum {string}
    EvaluationLevel: "campaign" | "creative";
    EvaluationSummary: {
      // @example d7
      cohort_age: components["schemas"]["CohortAge"];
      // @example 91.4
      data_trust: string | null;
      // Format: date
      // @example 2026-12-12
      eval_date: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      formula_version_id: string;
      gates: components["schemas"]["GateResult"][];
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example candidate
      label: components["schemas"]["Label"];
      // @example 68.50
      opportunity: string | null;
      // @example android
      os: components["schemas"]["Os"];
      // @example 18
      peer_size: number;
      // @example meta
      platform: string;
      // @example false
      platform_only: boolean;
      // @example 74.20
      score: string | null;
      score_breakdown: components["schemas"]["ScoreComponent"][];
    };
    EvidencedText: {
      // @example [
      //       "E1",
      //       "E3"
      //     ]
      evidence_ids: string[];
      // @example ROAS D7 đạt 0,42, cao hơn 81% Peer Group.
      text_vi: string;
    };
    FormulaThresholds: {
      // @example 70
      good_score: string;
      // @example 90
      min_coverage: string;
      // @example 82
      min_data_trust: string;
      // @example 68
      min_good_time_ratio: string;
      // @example 7
      winner_min_days_android: number;
      // @example 10
      winner_min_days_ios: number;
      // @example 400
      winner_min_installs: number;
      // @example 2500
      winner_min_spend_usd: string;
    };
    FormulaVersion: {
      // Format: date-time
      // @example null
      activated_at: string | null;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      app_id: string | null;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      created_by: string | null;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example android
      os: components["schemas"]["Os"] | null;
      // @example active
      status: components["schemas"]["FormulaVersionStatus"];
      thresholds: components["schemas"]["FormulaThresholds"];
      weights: components["schemas"]["FormulaWeights"];
    };
    FormulaVersionInput: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      app_id: string | null;
      // @example android
      os: components["schemas"]["Os"] | null;
      thresholds: components["schemas"]["FormulaThresholds"];
      weights: components["schemas"]["FormulaWeights"];
    };
    FormulaVersionList: {
      items: components["schemas"]["FormulaVersion"][];
    };
    // @enum {string}
    FormulaVersionStatus: "draft" | "active" | "retired";
    FormulaWeights: {
      // @example 0.20
      acq: string;
      // @example 0.15
      conv: string;
      // @example 0.10
      ret: string;
      // @example 0.35
      rev: string;
      // @example 0.10
      stab: string;
      // @example 0.10
      trust: string;
    };
    Freshness: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      ad_account_id: string;
      // @example LT Games VN 01
      ad_account_name: string;
      // Format: date-time
      // @example null
      last_synced_at: string | null;
      // Format: date
      // @example 2026-12-18
      latest_ok_date: string | null;
      // @example 23
      latest_ok_hour: number | null;
      // @example meta
      platform: string;
      // @example credential_error
      pull_blocked_by: components["schemas"]["PullBlock"] | null;
      // Format: date-time
      // @example null
      rate_limited_until: string | null;
    };
    FreshnessPage: {
      items: components["schemas"]["Freshness"][];
      // @example null
      next_cursor: string | null;
    };
    FxRate: {
      // Format: date-time
      // @example 2026-12-13T09:15:00+07:00
      fetched_at: string;
      // @example false
      is_override: boolean;
      // @example vietcombank
      provider: string;
      // @example false
      provisional: boolean;
      // @example 25420.0000
      rate: string;
      // Format: date
      // @example 2026-12-12
      rate_date: string;
      // @example USD
      source_currency: string;
      // @example VND
      target_currency: string;
    };
    FxRateList: {
      items: components["schemas"]["FxRate"][];
    };
    FxRateOverride: {
      // @example 25420.0000
      rate: string;
      // @example USD
      source_currency: string;
      // @example VND
      target_currency: string;
    };
    Gap: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      ad_account_id: string;
      // @example LT Games VN 01
      ad_account_name: string;
      // @example delivery
      kind: string;
      // Format: date-time
      // @example null
      last_synced_at: string | null;
      // @example meta
      platform: string;
      // Format: date
      // @example 2026-12-12
      reporting_date: string;
      // @example 13
      reporting_hour: number;
      // @example gap_retrying
      status: components["schemas"]["GapStatus"];
    };
    GapPage: {
      items: components["schemas"]["Gap"][];
      // @example null
      next_cursor: string | null;
    };
    // @enum {string}
    GapStatus: "pending" | "gap_retrying";
    // @enum {string}
    Gate: "g1_days" | "g2_spend" | "g3_installs" | "g4_trust" | "g5_stability";
    GateResult: {
      // @example g2_spend
      gate: components["schemas"]["Gate"];
      // @example 3120.4500
      observed: string | null;
      // @example true
      passed: boolean;
      // @example 2500
      threshold: string | null;
    };
    HookSpread: {
      // @description Creatives with a trusted hook_seconds
      // @example 2
      creatives: number;
      // @example 1.5
      median: string | null;
      // @example 1.25
      p25: string | null;
      // @example 1.75
      p75: string | null;
    };
    HookTiming: {
      all: components["schemas"]["HookSpread"];
      top: components["schemas"]["HookSpread"];
    };
    HourSyncItem: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      ad_account_id: string;
      // @example [
      //       13,
      //       14
      //     ]
      hours: number[];
      // Format: date
      // @example 2026-12-12
      reporting_date: string;
    };
    HourSyncQueued: {
      // @enum {string}
      status: "queued";
    };
    HourSyncRequest: {
      items: components["schemas"]["HourSyncItem"][];
    };
    Insight: {
      // @example Hook dạng câu hỏi có Win Rate cao hơn 1,42 lần.
      ai_text_vi: string | null;
      // Format: date-time
      // @example 2026-12-13T09:15:00+07:00
      created_at: string;
      // @example [
      //       "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
      //     ]
      evidence_lift_ids: string[];
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example {
      //       "attribute": "hook_type",
      //       "value": "question",
      //       "lift": "1.42"
      //     }
      params: {
        [key: string]: unknown;
      };
      // Format: date-time
      // @example null
      reviewed_at: string | null;
      // Format: uuid
      // @example null
      reviewed_by: string | null;
      scope: components["schemas"]["InsightScope"];
      // @example ATTRIBUTE_LIFT_HIGH
      statement_code: string;
      // @example proposed
      status: components["schemas"]["InsightStatus"];
    };
    InsightPage: {
      items: components["schemas"]["Insight"][];
      // @example null
      next_cursor: string | null;
    };
    InsightReview: {
      // @example confirmed
      status: components["schemas"]["InsightReviewStatus"];
    };
    // @enum {string}
    InsightReviewStatus: "confirmed" | "retired";
    InsightScope: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      app_id: string | null;
      // @example android
      os: components["schemas"]["Os"] | null;
      // @example meta
      platform: string | null;
    };
    // @enum {string}
    InsightStatus: "proposed" | "confirmed" | "retired";
    KeyRequestDay: {
      // Format: date
      // @example 2026-12-12
      date: string;
      // @description Null when the requests of that time were not counted
      // @example 1240
      requests: number | null;
    };
    KeyRequestDays: {
      // Format: date
      // @description First day (Asia/Ho_Chi_Minh) whose requests were counted
      // @example 2026-12-12
      counted_from: string | null;
      days: components["schemas"]["KeyRequestDay"][];
    };
    // @enum {string}
    KeyStatus: "active" | "error" | "disabled" | "cooling" | "inactive";
    // @enum {string}
    KeyType: "platform" | "ai";
    KeyUsage: {
      // Format: date-time
      // @example null
      cooldown_until: string | null;
      // Format: date
      // @description First day (Asia/Ho_Chi_Minh) whose requests were counted
      // @example 2026-12-12
      counted_from: string | null;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example Meta system user
      label: string | null;
      // @example null
      last_error_code: string | null;
      // @example meta
      provider: components["schemas"]["CredentialProvider"];
      // @description Null when the requests of that time were not counted
      // @example 12480
      requests_last_7_days: number | null;
      // @description Null when the requests of that time were not counted
      // @example 1240
      requests_today: number | null;
      // @description Null when the requests of that time were not counted
      // @example 1812
      requests_yesterday: number | null;
      // @example active
      status: components["schemas"]["KeyStatus"];
      // @example platform
      type: components["schemas"]["KeyType"];
    };
    KeyUsageList: {
      items: components["schemas"]["KeyUsage"][];
    };
    // @enum {string}
    Label: "learning" | "candidate" | "winner" | "fatigued" | "underperform";
    LabelChange: {
      // Format: date
      // @example 2026-12-12
      changed_on: string;
      // @example candidate
      from_label: components["schemas"]["Label"] | null;
      // @example campaign
      level: components["schemas"]["EvaluationLevel"];
      // @example BS_AND_VN_AEO_1212
      name: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      subject_id: string;
      // @example candidate
      to_label: components["schemas"]["Label"];
    };
    // @enum {string}
    LiftBasis: "mmp" | "platform_only";
    LiftList: {
      items: components["schemas"]["LiftRow"][];
    };
    LiftRow: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      app_id: string;
      // @example hook_type
      attribute: string;
      // @example mmp
      basis: components["schemas"]["LiftBasis"];
      // @example 1.9204
      ci_high: string;
      // @example 1.0512
      ci_low: string;
      // @example d7
      cohort_age: components["schemas"]["CohortAge"];
      // Format: date
      // @example 2026-12-12
      computed_on: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example 1.4207
      lift: string;
      // @example android
      os: components["schemas"]["Os"];
      // @example meta
      platform: string;
      // @example question
      value: string;
      // @example 0.3235
      win_rate_with: string;
      // @example 0.2277
      win_rate_without: string;
      // @example 34
      with_n: number;
      // @example 112
      without_n: number;
    };
    // @description Anthropic output_config.effort; only when provider or fallback_provider is anthropic
    // @enum {string}
    LlmEffort: "low" | "medium" | "high" | "xhigh" | "max";
    LlmKey: {
      // Format: date-time
      // @example null
      cooldown_until: string | null;
      // Format: date-time
      // @example 2026-12-13T09:15:00+07:00
      created_at: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @description Last four characters of the secret, for display
      // @example a1b2
      key_last4: string;
      // @example Gemini chính
      label: string;
      // @description Code only, never the provider text
      // @example null
      last_error_code: components["schemas"]["LlmKeyErrorCode"] | null;
      // Format: date-time
      // @example null
      last_tested_at: string | null;
      // @example gemini-2.5-flash
      model: string;
      // @example gemini
      provider: components["schemas"]["LlmProvider"];
      // @example 1500
      rpd_limit: number;
      // @example 60
      rpm_limit: number;
      // @example active
      status: components["schemas"]["LlmKeyStatus"];
      // @example 1000000
      tpm_limit: number;
      // Format: date-time
      // @example 2026-12-13T09:15:00+07:00
      updated_at: string;
      // @description Calls today, counted in the provider's quota day
      // @example 12
      used_today: number;
    };
    LlmKeyDraftTestInput: {
      // @example gemini
      provider: components["schemas"]["LlmProvider"];
      // @example {
      //       "api_key": "AIza..."
      //     }
      secret: {
        [key: string]: string;
      };
    };
    LlmKeyDraftTestResult: {
      // @example true
      ok: boolean;
    };
    // @description Code only, never the provider text
    // @enum {string}
    LlmKeyErrorCode:
      | "invalid_key"
      | "quota_minute"
      | "quota_day"
      | "model_unavailable"
      | "transient"
      | "decrypt_failed"
      | "test_failed";
    LlmKeyInput: {
      // @example Gemini chính
      label: string;
      // @example gemini-2.5-flash
      model?: string;
      // @example gemini
      provider: components["schemas"]["LlmProvider"];
      // @example 1500
      rpd_limit?: number;
      // @example 60
      rpm_limit?: number;
      // @description Write-only. gemini, openai: api_key. gemini_gateway: base_url, api_key. anthropic: gateway.
      // @example {
      //       "api_key": "AIza..."
      //     }
      secret: {
        [key: string]: string;
      };
      // @example 1000000
      tpm_limit?: number;
    };
    LlmKeyList: {
      items: components["schemas"]["LlmKey"][];
    };
    LlmKeySecretInput: {
      // @description Write-only, same fields as when the key was created
      // @example {
      //       "api_key": "AIza..."
      //     }
      secret: {
        [key: string]: string;
      };
    };
    // @description Only an admin can turn a key off or on; cooling and error are set by the system
    // @enum {string}
    LlmKeySettableStatus: "active" | "inactive";
    // @enum {string}
    LlmKeyStatus: "active" | "inactive" | "cooling" | "error";
    LlmKeyUpdate: {
      // @example Gemini chính
      label?: string;
      // @example gemini-2.5-flash
      model?: string;
      // @example 1500
      rpd_limit?: number;
      // @example 60
      rpm_limit?: number;
      // @description Only an admin can turn a key off or on; cooling and error are set by the system
      status?: components["schemas"]["LlmKeySettableStatus"];
      // @example 1000000
      tpm_limit?: number;
    };
    LlmModelOption: {
      // @example 2
      input_usd_per_million_tokens: string;
      // @example claude-sonnet-5-5
      model: string;
      // @example 10
      output_usd_per_million_tokens: string;
      // @example anthropic
      provider: components["schemas"]["LlmProvider"];
    };
    // @description null resets the purpose to the built-in routing
    // @enum {string}
    LlmProvider: "gemini" | "gemini_gateway" | "openai" | "anthropic";
    LoginRequest: {
      // Format: email
      // @example analyst@lutech.vn
      email: string;
      // Format: password
      // @example correct horse battery staple
      password: string;
      // @example k3c9-2mfa-x81q
      recovery_code?: string;
      // @example 123456
      totp_code?: string;
    };
    // @enum {string}
    MediaKind: "video" | "image" | "playable";
    Metric: {
      // @description An input is still Pending; render as a dash
      // @example false
      pending: boolean;
      // @example 1.2345
      value: string | null;
    };
    // @enum {string}
    Monetization: "iaa" | "iap" | "sub" | "hybrid";
    NamingConvention: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      ad_account_id: string;
      // Format: date-time
      // @example 2026-12-13T09:15:00+07:00
      created_at: string;
      fields: components["schemas"]["NamingField"][];
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example _
      separator: string;
      // @example active
      status: components["schemas"]["NamingConventionStatus"];
      // @example 3
      version: number;
    };
    NamingConventionInput: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      ad_account_id: string;
      fields: components["schemas"]["NamingField"][];
      // @example _
      separator: string;
    };
    NamingConventionList: {
      items: components["schemas"]["NamingConvention"][];
    };
    // @enum {string}
    NamingConventionStatus: "draft" | "active" | "retired";
    NamingField: {
      // @example concept
      attribute: string;
      // @description Zero-based token position in the split name
      // @example 2
      position: number;
    };
    NamingPreview: {
      // @example {
      //       "concept": "hook-question"
      //     }
      attributes: {
        [key: string]: string;
      };
      // @example true
      matched: boolean;
    };
    NamingPreviewRequest: {
      // @example BS_UGC_hook-question_9x16_v2
      name: string;
    };
    // @enum {string}
    Os: "android" | "ios";
    // @enum {string}
    OsFilter: "android" | "ios" | "all";
    Overview: {
      by_platform: components["schemas"]["PlatformSpend"][];
      daily: components["schemas"]["OverviewDailyPoint"][];
      kpis: components["schemas"]["OverviewKpis"];
      recent_label_changes: components["schemas"]["LabelChange"][];
    };
    OverviewDailyPoint: {
      // Format: date
      // @example 2026-12-12
      date: string;
      roas_d7: components["schemas"]["Metric"];
      // @example 1620.3300
      spend: string;
    };
    OverviewKpis: {
      cpi: components["schemas"]["Metric"];
      // @example 91.4
      data_trust: string | null;
      installs: components["schemas"]["Metric"];
      roas_d7: components["schemas"]["Metric"];
      // @example 48210.5500
      spend: string;
      // @example 12
      winners: number;
    };
    PermissionEntry: {
      // @example view
      action: string;
      // @example campaigns
      feature: string;
      // @example campaigns.view
      key: string;
      // @description Changing it requires step-up
      // @example false
      sensitive: boolean;
    };
    PermissionList: {
      items: components["schemas"]["PermissionEntry"][];
    };
    PermissionOverrides: {
      // @example [
      //       "insights.review"
      //     ]
      grant: string[];
      // @example [
      //       "creatives.merge_split"
      //     ]
      revoke: string[];
    };
    PlatformHookRate: {
      // @description Hook views over impressions of this Ad Platform, in percent
      hook_rate: components["schemas"]["Metric"];
      // @example meta
      platform: string;
    };
    PlatformMedia: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      ad_account_id: string;
      // @example 120210000000000001
      external_ref: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example video
      kind: components["schemas"]["MediaKind"];
      // @example 0.970
      link_confidence: string;
      // @example phash
      link_source: components["schemas"]["CreativeLinkSource"];
      // @example meta
      platform: string;
      // Format: uri
      // @example https://cdn.example.com/thumbs/ugc-q.jpg
      thumbnail_url: string | null;
    };
    PlatformSpend: {
      // @example meta
      platform: string;
      // @example 30120.1000
      spend: string;
    };
    // @description What the app sends to Adjust as revenue: the price with tax, without tax, or the proceeds it keeps
    // @enum {string}
    PriceBasis: "gross_incl_tax" | "gross_excl_tax" | "net";
    // @enum {string}
    PullBlock: "credential_error" | "credential_disabled" | "credential_missing";
    // @enum {string}
    RankingMetric: "roas" | "spend" | "ipm" | "ctr" | "hook_rate";
    Recommendation: {
      actions: components["schemas"]["RecommendedAction"][];
      claims: components["schemas"]["EvidencedText"][];
      counter_evidence: components["schemas"]["EvidencedText"][];
      // Format: date-time
      // @example 2026-12-13T09:15:00+07:00
      created_at: string;
      // Format: uuid
      // @example null
      decided_by: string | null;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      evaluation_id: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example shown
      status: components["schemas"]["RecommendationStatus"];
      // @example hold
      verdict: components["schemas"]["Verdict"];
      // @example passed
      verifier_result: components["schemas"]["VerifierResult"];
    };
    RecommendationDecision: {
      // @example accepted
      status: components["schemas"]["RecommendationDecisionStatus"];
    };
    // @enum {string}
    RecommendationDecisionStatus: "accepted" | "rejected";
    RecommendationRef: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example shown
      status: components["schemas"]["RecommendationStatus"];
      // @example hold
      verdict: components["schemas"]["Verdict"];
    };
    RecommendationRequest: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      evaluation_id: string;
    };
    // @enum {string}
    RecommendationStatus: "shown" | "accepted" | "rejected";
    RecommendedAction: {
      // @example increase_budget_20
      action: string;
      // @example [
      //       "E1"
      //     ]
      evidence_ids: string[];
    };
    ReconcileQueued: {
      // @enum {string}
      status: "queued";
    };
    ReconcileRequest: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      adAccountId?: string;
      // @default window
      // @example today
      // @enum {string}
      scope: "window" | "today";
    };
    ReconciliationSummary: {
      // @example null
      last_error: string | null;
      // Format: date-time
      // @example null
      last_failed_at: string | null;
      // Format: date-time
      // @example null
      last_run_at: string | null;
      // @example 3
      suspect_hours: number;
    };
    RecoveryCodes: {
      // @example [
      //       "k3c9-2mfa-x81q",
      //       "p0dz-77ab-m2kc"
      //     ]
      recovery_codes: string[];
    };
    RevenueSettings: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      app_id: string;
      // @description Store fee schedule. Before a stream's first row: 30%, or 15% for an Android subscription
      fees: components["schemas"]["StoreFee"][];
      // @description The app's Adjust revenue events were checked to be real purchases; IAP does not count until then
      // @example false
      iap_verified: boolean;
      // @description What the app sends to Adjust as revenue: the price with tax, without tax, or the proceeds it keeps
      // @example gross_incl_tax
      price_basis: components["schemas"]["PriceBasis"];
      // @example 0.02
      refund_rate: string;
      // @description Blended VAT/GST in the price
      // @example 0.1
      tax_rate: string;
    };
    RevenueSettingsInput: {
      // @description Store fee schedule. Before a stream's first row: 30%, or 15% for an Android subscription
      fees: components["schemas"]["StoreFee"][];
      // @description The app's Adjust revenue events were checked to be real purchases; IAP does not count until then
      // @example false
      iap_verified: boolean;
      // @description What the app sends to Adjust as revenue: the price with tax, without tax, or the proceeds it keeps
      // @example gross_incl_tax
      price_basis: components["schemas"]["PriceBasis"];
      // @example 0.02
      refund_rate: string;
      // @description Blended VAT/GST in the price
      // @example 0.1
      tax_rate: string;
    };
    RevenueSplit: {
      ad: components["schemas"]["Metric"];
      counted: components["schemas"]["Metric"];
      iap: components["schemas"]["Metric"];
      sub: components["schemas"]["Metric"];
    };
    // @enum {string}
    RevenueStream: "iap" | "sub";
    Role: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @description A system Role cannot be deleted
      // @example false
      is_system: boolean;
      // @description Whom holders manage. system: everybody, with every Permission and App. branch: everybody but system. leader: members of the Teams they lead. member: nobody.
      // @example member
      level: components["schemas"]["RoleLevel"];
      // @example analyst
      name: string;
      // @example [
      //       "overview.view",
      //       "campaigns.view"
      //     ]
      permissions: string[];
      // @example false
      require_2fa: boolean;
      // @example 4
      user_count: number;
    };
    RoleInput: {
      // @description Whom holders manage. system: everybody, with every Permission and App. branch: everybody but system. leader: members of the Teams they lead. member: nobody.
      // @example member
      level: components["schemas"]["RoleLevel"];
      // @example analyst
      name: string;
      // @example [
      //       "overview.view",
      //       "campaigns.view"
      //     ]
      permissions: string[];
      // @example false
      require_2fa: boolean;
    };
    // @description Whom holders manage. system: everybody, with every Permission and App. branch: everybody but system. leader: members of the Teams they lead. member: nobody.
    // @enum {string}
    RoleLevel: "system" | "branch" | "leader" | "member";
    RoleList: {
      items: components["schemas"]["Role"][];
    };
    ScoreComponent: {
      // @example rev
      component: components["schemas"]["ScoreComponentKey"];
      // @example 81.5
      percentile: string | null;
      // @example 0.35
      weight: string;
    };
    // @enum {string}
    ScoreComponentKey: "rev" | "acq" | "conv" | "ret" | "stab" | "trust";
    SecuritySettings: {
      // @example 5
      lockout_attempts: number;
      // @example 15
      lockout_minutes: number;
      // @example false
      require_2fa_all: boolean;
      // @description Idle session timeout in minutes
      // @example 720
      session_idle_minutes: number;
    };
    Session: {
      // @description Send back in the X-CSRF-Token header on every non-GET request
      // @example c2f1d9b7e4a84c0f9b3a
      csrf_token: string;
      user: components["schemas"]["CurrentUser"];
    };
    SetAvatarRequest: {
      // @description Id of a preset avatar, <theme>-<name>; null shows the initials
      // @example animal-fox
      avatar: string | null;
    };
    // @enum {string}
    SortOrder: "asc" | "desc";
    StepUpGrant: {
      // Format: date-time
      // @example 2026-12-13T09:25:00+07:00
      expires_at: string;
    };
    StepUpRequest: {
      // Format: password
      // @example correct horse battery staple
      password?: string;
      // @example 123456
      totp_code?: string;
    };
    StoreFee: {
      // Format: date
      // @example 2026-01-01
      effective_from: string;
      // @description Share kept by the store, 0 to < 1
      // @example 0.15
      rate: string;
      // @example iap
      stream: components["schemas"]["RevenueStream"];
    };
    Team: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      leaders: components["schemas"]["TeamPerson"][];
      members: components["schemas"]["TeamPerson"][];
      // @example Puzzle
      name: string;
    };
    TeamInput: {
      // @description Users whose Role has the leader level
      // @example [
      //       "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
      //     ]
      leader_ids: string[];
      // @description Users whose Role has the member level and who are in no other Team
      // @example []
      member_ids: string[];
      // @example Puzzle
      name: string;
    };
    TeamList: {
      items: components["schemas"]["Team"][];
    };
    TeamPerson: {
      // @example Minh Anh
      display_name: string;
      // Format: email
      // @example analyst@lutech.vn
      email: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
    };
    TeamRef: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example Puzzle
      name: string;
    };
    TopCreative: {
      // @example DRAMA_cliffhanger_v3
      display_name: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example 1.62
      metric: string;
      roas: components["schemas"]["Metric"];
      // @example 420
      spend_usd: string;
      // Format: uri
      // @example https://cdn.example.com/thumbs/drama.jpg
      thumbnail_url: string | null;
    };
    TotpCodeRequest: {
      // @example 123456
      code: string;
    };
    TwoFactorSetup: {
      // @example otpauth://totp/Ads%20Analytics:analyst%40lutech.vn?secret=JBSWY3DPEHPK3PXP
      otpauth_url: string;
      // @example JBSWY3DPEHPK3PXP
      secret: string;
    };
    UnmappedCampaign: {
      // @example LT Games VN 01
      ad_account_name: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // @example BS_AND_VN_AEO_1212
      name: string;
      // @example meta
      platform: string;
    };
    UnmappedCampaignPage: {
      items: components["schemas"]["UnmappedCampaign"][];
      // @example null
      next_cursor: string | null;
      // @description Unmapped Campaigns with Delivery, across all pages
      // @example 42
      total: number;
    };
    User: {
      app_scope: components["schemas"]["AppScope"];
      // @example Minh Anh
      display_name: string;
      // Format: email
      // @example analyst@lutech.vn
      email: string;
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      id: string;
      // Format: date-time
      // @example null
      last_login_at: string | null;
      // @example [
      //       "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
      //     ]
      role_ids: string[];
      // @description Whom holders manage. system: everybody, with every Permission and App. branch: everybody but system. leader: members of the Teams they lead. member: nobody.
      // @example member
      role_level: components["schemas"]["RoleLevel"];
      // @example active
      status: components["schemas"]["UserStatus"];
      // @description Teams that a Leader leads or a member is in
      teams: components["schemas"]["TeamRef"][];
      // @example true
      two_factor_enabled: boolean;
    };
    UserAppScope: {
      // @description True when the user sees every App
      // @example false
      all: boolean;
      // @example [
      //       "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
      //     ]
      app_ids: string[];
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      user_id: string;
    };
    UserCreate: {
      // @example Minh Anh
      display_name: string;
      // Format: email
      // @example analyst@lutech.vn
      email: string;
      // Format: password
      // @example a temporary password
      initial_password: string;
      // @description Permission Overrides on top of the Role
      overrides?: components["schemas"]["PermissionOverrides"];
      // @example [
      //       "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
      //     ]
      role_ids: string[];
    };
    UserOverrides: {
      // @example [
      //       "overview.view",
      //       "insights.review"
      //     ]
      effective_permissions: string[];
      // @example [
      //       "insights.review"
      //     ]
      grant: string[];
      // @example [
      //       "creatives.merge_split"
      //     ]
      revoke: string[];
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      user_id: string;
    };
    UserPage: {
      items: components["schemas"]["User"][];
      // @example null
      next_cursor: string | null;
    };
    // @enum {string}
    UserStatus: "active" | "disabled" | "locked";
    // @description active also clears a temporary login lock
    // @enum {string}
    UserStatusInput: "active" | "disabled";
    UserUpdate: {
      // @example Minh Anh
      display_name?: string;
      role_ids?: string[];
      // @description active also clears a temporary login lock
      status?: components["schemas"]["UserStatusInput"];
    };
    // @enum {string}
    VelocityMetric: "roas_d7" | "ipm";
    VelocityPoint: {
      // @example -0.0030
      acceleration: string | null;
      // Format: date
      // @example 2026-12-12
      date: string;
      // @example roas_d7
      metric: components["schemas"]["VelocityMetric"];
      value: components["schemas"]["Metric"];
      // @example 0.0120
      velocity: string | null;
    };
    // @enum {string}
    Verdict: "scale" | "hold" | "cut" | "refresh_creative" | "insufficient_evidence";
    // @enum {string}
    VerifierResult: "passed" | "rejected";
    WinningAttribute: {
      // @example hook_type
      attribute: string;
      // @description Highest top_share with index >= 1.2 and top_count >= 2; null when nothing stands out
      // @example cliffhanger
      typical: string | null;
      values: components["schemas"]["WinningValue"][];
    };
    WinningPattern: {
      // Format: uuid
      // @example 3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21
      app_id: string;
      attributes: components["schemas"]["WinningAttribute"][];
      // @description Creatives with min_spend and a known Ranking Metric
      // @example 12
      candidates: number;
      // Format: date
      // @example 2026-11-18
      from: string;
      hook_timing: components["schemas"]["HookTiming"];
      // @example 100
      min_spend: string;
      // @example null
      platform: string | null;
      // @example roas
      ranking: components["schemas"]["RankingMetric"];
      // @description Why the status is insufficient
      // @example null
      reason: components["schemas"]["WinningPatternReason"] | null;
      // @example ready
      status: components["schemas"]["WinningPatternStatus"];
      // Format: date
      // @example 2026-12-17
      to: string;
      // @description The Top Creatives, best first, at most 100
      top_creatives: components["schemas"]["TopCreative"][];
      // @description ceil(candidates / 4); 0 when insufficient
      // @example 3
      top_n: number;
    };
    // @description Why the status is insufficient
    // @enum {string}
    WinningPatternReason: "too_few_candidates" | "hook_rate_needs_one_platform";
    // @enum {string}
    WinningPatternStatus: "ready" | "insufficient";
    WinningValue: {
      // @example 3
      all_count: number;
      // @example 0.25
      all_share: string;
      // @example 2.666667
      index: string | null;
      // @description ROAS of the Top Creatives with the value
      roas: components["schemas"]["Metric"];
      // @description Spend of the Top Creatives
      // @example 640
      spend_usd: string;
      // @example 2
      top_count: number;
      // @example 0.666667
      top_share: string;
      // @description Catalog slug, a hook_seconds band (0-1 to 5+) or unknown when no value is trusted
      // @example cliffhanger
      value: string;
    };
  };
  responses: never;
  parameters: never;
  requestBodies: never;
  headers: never;
  pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
  listAdAccounts: {
    parameters: {
      query?: {
        // @description Opaque cursor from next_cursor of the previous page
        cursor?: string;
        // @description Filter by tracking state; tracked and active accounts come first
        is_tracked?: boolean;
        limit?: number;
        platform?: string;
        // @description Search the account name, its platform id (customer / advertiser / act_ id) or its credential label
        q?: string;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "platform": "meta",
          //           "external_id": "act_1234567890",
          //           "name": "LT Games VN 01",
          //           "currency": "VND",
          //           "timezone": "Asia/Ho_Chi_Minh",
          //           "is_tracked": true,
          //           "credential_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "last_seen_spend_at": null,
          //           "platform_status": "active",
          //           "platform_status_reason": "META_ACCOUNT_STATUS_2",
          //           "status_checked_at": null
          //         }
          //       ],
          //       "next_cursor": null,
          //       "total": 42
          //     }
          "application/json": components["schemas"]["AdAccountPage"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  updateAdAccount: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["AdAccountUpdate"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "platform": "meta",
          //       "external_id": "act_1234567890",
          //       "name": "LT Games VN 01",
          //       "currency": "VND",
          //       "timezone": "Asia/Ho_Chi_Minh",
          //       "is_tracked": true,
          //       "credential_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "last_seen_spend_at": null,
          //       "platform_status": "active",
          //       "platform_status_reason": "META_ACCOUNT_STATUS_2",
          //       "status_checked_at": null
          //     }
          "application/json": components["schemas"]["AdAccount"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getAdAccountSummary: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "total": 60,
          //       "active": 45,
          //       "inactive": 12,
          //       "unknown": 3,
          //       "tracked": 38
          //     }
          "application/json": components["schemas"]["AdAccountSummary"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  trackAdAccounts: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["AdAccountBulkTrack"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "updated": 12
          //     }
          "application/json": components["schemas"]["AdAccountBulkTrackResult"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listAdjustMappings: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "app_name": "Bubble Shooter",
          //           "os": "android",
          //           "adjust_app_token": "a1b2c3d4e5f6",
          //           "adjust_token_source": "auto"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["AdjustMappingList"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  updateAdjustMapping: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        app_id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["AdjustMappingInput"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "app_name": "Bubble Shooter",
          //       "os": "android",
          //       "adjust_app_token": "a1b2c3d4e5f6",
          //       "adjust_token_source": "auto"
          //     }
          "application/json": components["schemas"]["AdjustMapping"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  syncAdjustMappings: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "matched": [
          //         {
          //           "adjust_app_token": "a1b2c3d4e5f6",
          //           "adjust_app_name": "Bubble Shooter",
          //           "same_store_id": false,
          //           "campaign_count": 22,
          //           "install_count": 8599,
          //           "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "app_name": "Bubble Shooter",
          //           "os": "android"
          //         }
          //       ],
          //       "unmatched": [
          //         {
          //           "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "app_name": "Bubble Shooter",
          //           "store_id": "com.lutech.bubbleshooter",
          //           "os": "android",
          //           "candidates": [
          //             {
          //               "adjust_app_token": "a1b2c3d4e5f6",
          //               "adjust_app_name": "Bubble Shooter",
          //               "same_store_id": false,
          //               "campaign_count": 22,
          //               "install_count": 8599
          //             }
          //           ]
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["AdjustTokenSync"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getAiPurposeSettings: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "purpose": "EVALUATION_EXPLAIN",
          //           "provider": "anthropic",
          //           "model": "claude-sonnet-5-5",
          //           "effort": "low",
          //           "fallback_provider": "anthropic",
          //           "fallback_model": "gemini-2.5-flash",
          //           "daily_budget_usd": "5",
          //           "updated_at": null
          //         }
          //       ],
          //       "models": [
          //         {
          //           "provider": "anthropic",
          //           "model": "claude-sonnet-5-5",
          //           "input_usd_per_million_tokens": "2",
          //           "output_usd_per_million_tokens": "10"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["AiPurposeSettings"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  updateAiPurposeSettings: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["AiPurposeSettingsInput"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "purpose": "EVALUATION_EXPLAIN",
          //           "provider": "anthropic",
          //           "model": "claude-sonnet-5-5",
          //           "effort": "low",
          //           "fallback_provider": "anthropic",
          //           "fallback_model": "gemini-2.5-flash",
          //           "daily_budget_usd": "5",
          //           "updated_at": null
          //         }
          //       ],
          //       "models": [
          //         {
          //           "provider": "anthropic",
          //           "model": "claude-sonnet-5-5",
          //           "input_usd_per_million_tokens": "2",
          //           "output_usd_per_million_tokens": "10"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["AiPurposeSettings"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listApiKeys: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "name": "Finance cost sync",
          //           "prefix": "aik_7f3a",
          //           "scopes": [
          //             "export_cost"
          //           ],
          //           "last_used_at": null,
          //           "revoked_at": null,
          //           "created_at": "2026-12-13T09:15:00+07:00"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["ApiKeyList"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  createApiKey: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["ApiKeyCreate"];
      };
    };
    responses: {
      // @description Success
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "name": "Finance cost sync",
          //       "prefix": "aik_7f3a",
          //       "scopes": [
          //         "export_cost"
          //       ],
          //       "last_used_at": null,
          //       "revoked_at": null,
          //       "created_at": "2026-12-13T09:15:00+07:00",
          //       "secret": "aik_7f3a.9d2c4b1e8f7a6b5c"
          //     }
          "application/json": components["schemas"]["ApiKeyCreated"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  revokeApiKey: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description No content
      204: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listApps: {
    parameters: {
      query?: {
        // @description Opaque cursor from next_cursor of the previous page
        cursor?: string;
        limit?: number;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "store_id": "com.lutech.bubbleshooter",
          //           "os": "android",
          //           "name": "Bubble Shooter",
          //           "monetization": "iaa",
          //           "cohort_primary_age": "d7",
          //           "adjust_app_token": "a1b2c3d4e5f6",
          //           "adjust_token_source": "auto",
          //           "campaign_count": 24,
          //           "ad_accounts": [
          //             {
          //               "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //               "platform": "meta",
          //               "external_id": "act_1234567890",
          //               "name": "LT Games VN 01",
          //               "is_tracked": true,
          //               "campaign_count": 12
          //             }
          //           ]
          //         }
          //       ],
          //       "next_cursor": null
          //     }
          "application/json": components["schemas"]["AppPage"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  createApp: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["AppInput"];
      };
    };
    responses: {
      // @description Success
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "store_id": "com.lutech.bubbleshooter",
          //       "os": "android",
          //       "name": "Bubble Shooter",
          //       "monetization": "iaa",
          //       "cohort_primary_age": "d7",
          //       "adjust_app_token": "a1b2c3d4e5f6",
          //       "adjust_token_source": "auto",
          //       "campaign_count": 24,
          //       "ad_accounts": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "platform": "meta",
          //           "external_id": "act_1234567890",
          //           "name": "LT Games VN 01",
          //           "is_tracked": true,
          //           "campaign_count": 12
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["App"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  updateApp: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["AppInput"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "store_id": "com.lutech.bubbleshooter",
          //       "os": "android",
          //       "name": "Bubble Shooter",
          //       "monetization": "iaa",
          //       "cohort_primary_age": "d7",
          //       "adjust_app_token": "a1b2c3d4e5f6",
          //       "adjust_token_source": "auto",
          //       "campaign_count": 24,
          //       "ad_accounts": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "platform": "meta",
          //           "external_id": "act_1234567890",
          //           "name": "LT Games VN 01",
          //           "is_tracked": true,
          //           "campaign_count": 12
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["App"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getCreativeCost: {
    parameters: {
      query: {
        from: string;
        // @description Spend in USD a Creative needs in the range to be compared
        min_spend?: string;
        // @description Ad Platform to compare on; the one with the most Spend of the App when absent
        platform?: string;
        to: string;
      };
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "platform": "meta",
          //       "platforms": [
          //         {
          //           "platform": "meta",
          //           "spend_usd": "5230"
          //         }
          //       ],
          //       "from": "2026-12-18",
          //       "to": "2026-12-31",
          //       "min_spend": "20",
          //       "min_creatives": 5,
          //       "total": {
          //         "spend_usd": "5230",
          //         "platform_installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "platform_cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "creatives": 148,
          //         "compared": 46
          //       },
          //       "coverage": [
          //         {
          //           "attribute": "hook_type",
          //           "labelled": 31
          //         }
          //       ],
          //       "groups": [
          //         {
          //           "attribute": "hook_type",
          //           "value": "asmr",
          //           "creatives": 9,
          //           "cheaper": 7,
          //           "spend_usd": "1210",
          //           "platform_installs": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "platform_cpi": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "ratio": "0.700029",
          //           "verdict": "cheaper",
          //           "samples": [
          //             {
          //               "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //               "display_name": "Battery_Emoji_ASMR_9x16_v3",
          //               "thumbnail_url": "https://cdn.example.com/thumbs/battery.jpg",
          //               "spend_usd": "420.5",
          //               "platform_installs": {
          //                 "value": "1.2345",
          //                 "pending": false
          //               },
          //               "platform_cpi": {
          //                 "value": "1.2345",
          //                 "pending": false
          //               }
          //             }
          //           ]
          //         }
          //       ],
          //       "creatives": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "display_name": "Battery_Emoji_ASMR_9x16_v3",
          //           "thumbnail_url": "https://cdn.example.com/thumbs/battery.jpg",
          //           "spend_usd": "420.5",
          //           "platform_installs": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "platform_cpi": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["CreativeCost"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getAppRevenueSettings: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "price_basis": "gross_incl_tax",
          //       "tax_rate": "0.1",
          //       "refund_rate": "0.02",
          //       "iap_verified": false,
          //       "fees": [
          //         {
          //           "stream": "iap",
          //           "effective_from": "2026-01-01",
          //           "rate": "0.15"
          //         }
          //       ],
          //       "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
          //     }
          "application/json": components["schemas"]["RevenueSettings"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  replaceAppRevenueSettings: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["RevenueSettingsInput"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "price_basis": "gross_incl_tax",
          //       "tax_rate": "0.1",
          //       "refund_rate": "0.02",
          //       "iap_verified": false,
          //       "fees": [
          //         {
          //           "stream": "iap",
          //           "effective_from": "2026-01-01",
          //           "rate": "0.15"
          //         }
          //       ],
          //       "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
          //     }
          "application/json": components["schemas"]["RevenueSettings"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getWinningPattern: {
    parameters: {
      query: {
        cohort_age?: components["schemas"]["CohortAge"];
        from: string;
        // @description Spend in USD a Creative needs in the range to be a candidate
        min_spend?: string;
        // @description Only this Ad Platform; required for ranking=hook_rate
        platform?: string;
        ranking?: components["schemas"]["RankingMetric"];
        to: string;
      };
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "status": "ready",
          //       "reason": null,
          //       "ranking": "roas",
          //       "platform": null,
          //       "from": "2026-11-18",
          //       "to": "2026-12-17",
          //       "min_spend": "100",
          //       "candidates": 12,
          //       "top_n": 3,
          //       "attributes": [
          //         {
          //           "attribute": "hook_type",
          //           "typical": "cliffhanger",
          //           "values": [
          //             {
          //               "value": "cliffhanger",
          //               "top_count": 2,
          //               "all_count": 3,
          //               "top_share": "0.666667",
          //               "all_share": "0.25",
          //               "index": "2.666667",
          //               "spend_usd": "640",
          //               "roas": {
          //                 "value": "1.2345",
          //                 "pending": false
          //               }
          //             }
          //           ]
          //         }
          //       ],
          //       "hook_timing": {
          //         "top": {
          //           "creatives": 2,
          //           "p25": "1.25",
          //           "median": "1.5",
          //           "p75": "1.75"
          //         },
          //         "all": {
          //           "creatives": 2,
          //           "p25": "1.25",
          //           "median": "1.5",
          //           "p75": "1.75"
          //         }
          //       },
          //       "top_creatives": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "display_name": "DRAMA_cliffhanger_v3",
          //           "thumbnail_url": "https://cdn.example.com/thumbs/drama.jpg",
          //           "metric": "1.62",
          //           "spend_usd": "420",
          //           "roas": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["WinningPattern"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listAuditLog: {
    parameters: {
      query?: {
        actor_id?: string;
        // @description Opaque cursor from next_cursor of the previous page
        cursor?: string;
        feature?: string;
        from?: string;
        limit?: number;
        to?: string;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "actor_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "actor_email": "admin@lutech.vn",
          //           "permission": "users.update",
          //           "action": "PUT /api/v1/users/{id}/overrides",
          //           "target_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "before": {
          //             "grant": []
          //           },
          //           "after": {
          //             "grant": [
          //               "insights.review"
          //             ]
          //           },
          //           "created_at": "2026-12-13T09:15:00+07:00"
          //         }
          //       ],
          //       "next_cursor": null
          //     }
          "application/json": components["schemas"]["AuditLogPage"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  disableTwoFactor: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["TotpCodeRequest"];
      };
    };
    responses: {
      // @description No content
      204: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  setupTwoFactor: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "secret": "JBSWY3DPEHPK3PXP",
          //       "otpauth_url": "otpauth://totp/Ads%20Analytics:analyst%40lutech.vn?secret=JBSWY3DPEHPK3PXP"
          //     }
          "application/json": components["schemas"]["TwoFactorSetup"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  verifyTwoFactor: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["TotpCodeRequest"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "recovery_codes": [
          //         "k3c9-2mfa-x81q",
          //         "p0dz-77ab-m2kc"
          //       ]
          //     }
          "application/json": components["schemas"]["RecoveryCodes"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  setAvatar: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["SetAvatarRequest"];
      };
    };
    responses: {
      // @description No content
      204: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  login: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["LoginRequest"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "user": {
          //         "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //         "email": "analyst@lutech.vn",
          //         "display_name": "Minh Anh",
          //         "avatar": "animal-fox",
          //         "roles": [
          //           "analyst"
          //         ],
          //         "role_level": "member",
          //         "permissions": [
          //           "overview.view",
          //           "campaigns.view",
          //           "creatives.view"
          //         ],
          //         "app_scope": {
          //           "all": false,
          //           "app_ids": [
          //             "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
          //           ]
          //         },
          //         "two_factor_enabled": false,
          //         "two_factor_required": false,
          //         "step_up_expires_at": null
          //       },
          //       "csrf_token": "c2f1d9b7e4a84c0f9b3a"
          //     }
          "application/json": components["schemas"]["Session"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  logout: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description No content
      204: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getMe: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "user": {
          //         "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //         "email": "analyst@lutech.vn",
          //         "display_name": "Minh Anh",
          //         "avatar": "animal-fox",
          //         "roles": [
          //           "analyst"
          //         ],
          //         "role_level": "member",
          //         "permissions": [
          //           "overview.view",
          //           "campaigns.view",
          //           "creatives.view"
          //         ],
          //         "app_scope": {
          //           "all": false,
          //           "app_ids": [
          //             "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
          //           ]
          //         },
          //         "two_factor_enabled": false,
          //         "two_factor_required": false,
          //         "step_up_expires_at": null
          //       },
          //       "csrf_token": "c2f1d9b7e4a84c0f9b3a"
          //     }
          "application/json": components["schemas"]["Session"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  changePassword: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["ChangePasswordRequest"];
      };
    };
    responses: {
      // @description No content
      204: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  stepUp: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["StepUpRequest"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "expires_at": "2026-12-13T09:25:00+07:00"
          //     }
          "application/json": components["schemas"]["StepUpGrant"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listCampaigns: {
    parameters: {
      query: {
        app_id?: string;
        // @description Opaque cursor from next_cursor of the previous page
        cursor?: string;
        from: string;
        label?: components["schemas"]["Label"];
        limit?: number;
        order?: components["schemas"]["SortOrder"];
        os?: components["schemas"]["Os"];
        platform?: string;
        // @description Case-insensitive name search
        q?: string;
        sort?: components["schemas"]["CampaignSort"];
        to: string;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "name": "BS_AND_VN_AEO_1212",
          //           "platform": "meta",
          //           "os": "android",
          //           "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "app_name": "Bubble Shooter",
          //           "spend": "3120.4500",
          //           "cpi": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "roas_d7": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "score": "74.20",
          //           "opportunity": "68.50",
          //           "gates": [
          //             {
          //               "gate": "g2_spend",
          //               "passed": true,
          //               "observed": "3120.4500",
          //               "threshold": "2500"
          //             }
          //           ],
          //           "label": "candidate",
          //           "platform_only": false
          //         }
          //       ],
          //       "next_cursor": null
          //     }
          "application/json": components["schemas"]["CampaignPage"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getCampaign: {
    parameters: {
      query?: {
        // @description Start of the range of the Totals, trend and Cohort curve. Default: 30 days ending today (UTC+7)
        from?: string;
        // @description Required with from
        to?: string;
      };
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "name": "BS_AND_VN_AEO_1212",
          //       "platform": "meta",
          //       "os": "android",
          //       "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "app_name": "Bubble Shooter",
          //       "spend": "3120.4500",
          //       "cpi": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "roas_d7": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "score": "74.20",
          //       "opportunity": "68.50",
          //       "gates": [
          //         {
          //           "gate": "g2_spend",
          //           "passed": true,
          //           "observed": "3120.4500",
          //           "threshold": "2500"
          //         }
          //       ],
          //       "label": "candidate",
          //       "platform_only": false,
          //       "ad_account_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "external_id": "120210000000000042",
          //       "status": "ACTIVE",
          //       "evaluation": {
          //         "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //         "eval_date": "2026-12-12",
          //         "platform": "meta",
          //         "os": "android",
          //         "cohort_age": "d7",
          //         "formula_version_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //         "peer_size": 18,
          //         "score": "74.20",
          //         "opportunity": "68.50",
          //         "label": "candidate",
          //         "data_trust": "91.4",
          //         "platform_only": false,
          //         "gates": [
          //           {
          //             "gate": "g2_spend",
          //             "passed": true,
          //             "observed": "3120.4500",
          //             "threshold": "2500"
          //           }
          //         ],
          //         "score_breakdown": [
          //           {
          //             "component": "rev",
          //             "weight": "0.35",
          //             "percentile": "81.5"
          //           }
          //         ]
          //       },
          //       "cohort_curve": [
          //         {
          //           "age": "d7",
          //           "roas": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "ltv": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ],
          //       "velocity": [
          //         {
          //           "date": "2026-12-12",
          //           "metric": "roas_d7",
          //           "value": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "velocity": "0.0120",
          //           "acceleration": "-0.0030"
          //         }
          //       ],
          //       "creatives": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "display_name": "UGC hook question 9x16 v2",
          //           "kind": "video",
          //           "thumbnail_url": "https://cdn.example.com/thumbs/ugc-q.jpg",
          //           "platforms": [
          //             "meta",
          //             "tiktok"
          //           ],
          //           "spend": "842.1000",
          //           "ipm": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "hook_rate": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "impressions": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "ctr": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "cpm": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "platform_installs": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "platform_cpi": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "campaign_count": 3,
          //           "first_delivery_date": "2026-10-15",
          //           "last_delivery_date": "2026-12-16",
          //           "score": "68.00",
          //           "label": "candidate",
          //           "platform_only": true,
          //           "attributes": [
          //             {
          //               "attribute": "hook_type",
          //               "value": "question",
          //               "source": "naming",
          //               "confidence": "0.950"
          //             }
          //           ]
          //         }
          //       ],
          //       "latest_recommendation": {
          //         "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //         "verdict": "hold",
          //         "status": "shown"
          //       }
          //     }
          "application/json": components["schemas"]["CampaignDetail"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  assignCampaignApp: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CampaignAppAssignment"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "campaign_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "app_mapping_source": "manual"
          //     }
          "application/json": components["schemas"]["CampaignAppMapping"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getCampaignCountries: {
    parameters: {
      query?: {
        // @description Start of the range of the Totals, trend and Cohort curve. Default: 30 days ending today (UTC+7)
        from?: string;
        // @description Required with from
        to?: string;
      };
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "from": "2026-11-17",
          //       "to": "2026-12-16",
          //       "freshness": {
          //         "delivery_synced_at": null,
          //         "cohort_synced_at": null
          //       },
          //       "delivery_coverage": {
          //         "active_days": 0,
          //         "missing_days": [
          //           "2026-12-15"
          //         ],
          //         "blocked_by": "untracked"
          //       },
          //       "totals": {
          //         "impressions": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "link_clicks": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpm": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "ctr": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "platform_installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "revenue_d0": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "roas_d0": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "revenue_dn": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "roas_dn": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "spend": {
          //           "value": "1.2345",
          //           "pending": false
          //         }
          //       },
          //       "rows": [
          //         {
          //           "impressions": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "link_clicks": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "cpm": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "ctr": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "installs": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "platform_installs": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "cpi": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "revenue_d0": {
          //             "ad": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "iap": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "sub": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "counted": {
          //               "value": "1.2345",
          //               "pending": false
          //             }
          //           },
          //           "roas_d0": {
          //             "ad": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "iap": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "sub": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "counted": {
          //               "value": "1.2345",
          //               "pending": false
          //             }
          //           },
          //           "revenue_dn": {
          //             "ad": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "iap": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "sub": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "counted": {
          //               "value": "1.2345",
          //               "pending": false
          //             }
          //           },
          //           "roas_dn": {
          //             "ad": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "iap": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "sub": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "counted": {
          //               "value": "1.2345",
          //               "pending": false
          //             }
          //           },
          //           "spend": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "country_code": "VN"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["CountryReport"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getCampaignDaily: {
    parameters: {
      query?: {
        // @description Start of the range of the Totals, trend and Cohort curve. Default: 30 days ending today (UTC+7)
        from?: string;
        // @description Required with from
        to?: string;
      };
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "from": "2026-11-17",
          //       "to": "2026-12-16",
          //       "freshness": {
          //         "delivery_synced_at": null,
          //         "cohort_synced_at": null
          //       },
          //       "totals": {
          //         "impressions": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "link_clicks": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpm": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "ctr": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "platform_installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "revenue_d0": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "roas_d0": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "revenue_dn": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "roas_dn": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "spend": "320.4500",
          //         "cpc": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "ipm": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "platform_cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "hook_rate": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "dn_age": "d7"
          //       },
          //       "cohort_ages": [
          //         {
          //           "age": "d3",
          //           "install_days": 11,
          //           "revenue": {
          //             "ad": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "iap": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "sub": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "counted": {
          //               "value": "1.2345",
          //               "pending": false
          //             }
          //           }
          //         }
          //       ],
          //       "days": [
          //         {
          //           "impressions": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "link_clicks": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "cpm": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "ctr": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "installs": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "platform_installs": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "cpi": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "revenue_d0": {
          //             "ad": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "iap": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "sub": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "counted": {
          //               "value": "1.2345",
          //               "pending": false
          //             }
          //           },
          //           "roas_d0": {
          //             "ad": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "iap": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "sub": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "counted": {
          //               "value": "1.2345",
          //               "pending": false
          //             }
          //           },
          //           "revenue_dn": {
          //             "ad": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "iap": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "sub": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "counted": {
          //               "value": "1.2345",
          //               "pending": false
          //             }
          //           },
          //           "roas_dn": {
          //             "ad": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "iap": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "sub": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "counted": {
          //               "value": "1.2345",
          //               "pending": false
          //             }
          //           },
          //           "spend": "320.4500",
          //           "cpc": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "ipm": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "platform_cpi": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "hook_rate": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "dn_age": "d7",
          //           "date": "2026-12-12"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["DailyReport"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getAttributePerformance: {
    parameters: {
      query: {
        app_id?: string;
        // @description Only the rows of this Creative Attribute
        attribute?: string;
        cohort_age?: components["schemas"]["CohortAge"];
        from: string;
        os?: components["schemas"]["Os"];
        // @description Hook Rate is answered only with one platform
        platform?: string;
        to: string;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "scope": {
          //         "app_id": null,
          //         "os": "android",
          //         "platform": "meta",
          //         "from": "2026-11-18",
          //         "to": "2026-12-17",
          //         "cohort_age": "d7",
          //         "attribute": null
          //       },
          //       "total": {
          //         "creatives": 5,
          //         "spend_usd": "900",
          //         "spend_share": "0.6",
          //         "impressions": 300000,
          //         "ctr": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpm": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "attributed_installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "ipm": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "roas": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "roas_coverage": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "hook_rate": {
          //           "value": "1.2345",
          //           "pending": false
          //         }
          //       },
          //       "items": [
          //         {
          //           "creatives": 5,
          //           "spend_usd": "900",
          //           "spend_share": "0.6",
          //           "impressions": 300000,
          //           "ctr": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "cpm": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "attributed_installs": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "cpi": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "ipm": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "roas": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "roas_coverage": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "hook_rate": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "attribute": "hook_type",
          //           "value": "cliffhanger"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["AttributePerformance"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listCreatives: {
    parameters: {
      query: {
        app_id?: string;
        attribute?: string;
        attribute_value?: string;
        // @description Opaque cursor from next_cursor of the previous page
        cursor?: string;
        from: string;
        label?: components["schemas"]["Label"];
        limit?: number;
        // @deprecated
        // @description Not served yet: true answers 400 VALIDATION_FAILED
        missing_attributes?: boolean;
        order?: components["schemas"]["SortOrder"];
        os?: components["schemas"]["Os"];
        platform?: string;
        q?: string;
        sort?: components["schemas"]["CreativeSort"];
        to: string;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "display_name": "UGC hook question 9x16 v2",
          //           "kind": "video",
          //           "thumbnail_url": "https://cdn.example.com/thumbs/ugc-q.jpg",
          //           "platforms": [
          //             "meta",
          //             "tiktok"
          //           ],
          //           "spend": "842.1000",
          //           "ipm": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "hook_rate": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "impressions": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "ctr": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "cpm": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "platform_installs": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "platform_cpi": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "campaign_count": 3,
          //           "first_delivery_date": "2026-10-15",
          //           "last_delivery_date": "2026-12-16",
          //           "score": "68.00",
          //           "label": "candidate",
          //           "platform_only": true,
          //           "attributes": [
          //             {
          //               "attribute": "hook_type",
          //               "value": "question",
          //               "source": "naming",
          //               "confidence": "0.950"
          //             }
          //           ]
          //         }
          //       ],
          //       "next_cursor": null
          //     }
          "application/json": components["schemas"]["CreativePage"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getCreative: {
    parameters: {
      query?: {
        // @description Start of the range of the figures. Default: 30 days ending today (UTC+7)
        from?: string;
        // @description Required with from
        to?: string;
      };
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "display_name": "UGC hook question 9x16 v2",
          //       "kind": "video",
          //       "thumbnail_url": "https://cdn.example.com/thumbs/ugc-q.jpg",
          //       "platforms": [
          //         "meta",
          //         "tiktok"
          //       ],
          //       "spend": "842.1000",
          //       "ipm": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "hook_rate": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "impressions": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "ctr": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "cpm": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "platform_installs": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "platform_cpi": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "campaign_count": 3,
          //       "first_delivery_date": "2026-10-15",
          //       "last_delivery_date": "2026-12-16",
          //       "score": "68.00",
          //       "label": "candidate",
          //       "platform_only": true,
          //       "attributes": [
          //         {
          //           "attribute": "hook_type",
          //           "value": "question",
          //           "source": "naming",
          //           "confidence": "0.950",
          //           "basis": "video_facts",
          //           "evidence": [
          //             {
          //               "at_ms": 400,
          //               "quote": "Sudden slap between two men"
          //             }
          //           ]
          //         }
          //       ],
          //       "preview_url": "https://fb.me/example-preview",
          //       "hook_rate_by_platform": [
          //         {
          //           "platform": "meta",
          //           "hook_rate": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ],
          //       "platform_media": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "platform": "meta",
          //           "ad_account_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "external_ref": "120210000000000001",
          //           "kind": "video",
          //           "thumbnail_url": "https://cdn.example.com/thumbs/ugc-q.jpg",
          //           "link_source": "phash",
          //           "link_confidence": "0.970"
          //         }
          //       ],
          //       "evaluations": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "eval_date": "2026-12-12",
          //           "platform": "meta",
          //           "os": "android",
          //           "cohort_age": "d7",
          //           "formula_version_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "peer_size": 18,
          //           "score": "74.20",
          //           "opportunity": "68.50",
          //           "label": "candidate",
          //           "data_trust": "91.4",
          //           "platform_only": false,
          //           "gates": [
          //             {
          //               "gate": "g2_spend",
          //               "passed": true,
          //               "observed": "3120.4500",
          //               "threshold": "2500"
          //             }
          //           ],
          //           "score_breakdown": [
          //             {
          //               "component": "rev",
          //               "weight": "0.35",
          //               "percentile": "81.5"
          //             }
          //           ]
          //         }
          //       ],
          //       "cohort_curve": [
          //         {
          //           "age": "d7",
          //           "roas": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "ltv": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ],
          //       "velocity": [
          //         {
          //           "date": "2026-12-12",
          //           "metric": "roas_d7",
          //           "value": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "velocity": "0.0120",
          //           "acceleration": "-0.0030"
          //         }
          //       ],
          //       "latest_recommendation": {
          //         "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //         "verdict": "hold",
          //         "status": "shown"
          //       },
          //       "last_synced_at": null,
          //       "delivery": {
          //         "impressions": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "link_clicks": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpm": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "ctr": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "platform_installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "revenue_d0": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "roas_d0": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "revenue_dn": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "roas_dn": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "spend": "320.4500",
          //         "cpc": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "ipm": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "platform_cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "hook_rate": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "dn_age": "d7"
          //       },
          //       "campaigns": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "name": "BS_AND_VN_AEO_1212",
          //           "platform": "meta",
          //           "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "app_name": "Bubble Shooter",
          //           "os": "android",
          //           "status": "ACTIVE",
          //           "spend": "120.5000",
          //           "impressions": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ],
          //       "ads": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "external_id": "120210000000000077",
          //           "name": "UGC hook question 9x16 v2 - ad 1",
          //           "status": "ACTIVE",
          //           "campaign_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "campaign_name": "BS_AND_VN_AEO_1212",
          //           "spend": "60.2500"
          //         }
          //       ],
          //       "ai_analysis": {
          //         "model": "gpt-5-mini",
          //         "analyzed_at": "2026-12-15T06:08:58.320Z",
          //         "summary": "Nữ chính bị tát giữa tiệc cưới, rồi tổng tài xuất hiện.",
          //         "raw": {
          //           "prompt_version": "attrs-v2",
          //           "applied_count": 2,
          //           "queued_count": 1,
          //           "discarded_count": 1
          //         }
          //       }
          //     }
          "application/json": components["schemas"]["CreativeDetail"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  updateCreativeAttributes: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreativeAttributesUpdate"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "display_name": "UGC hook question 9x16 v2",
          //       "kind": "video",
          //       "thumbnail_url": "https://cdn.example.com/thumbs/ugc-q.jpg",
          //       "platforms": [
          //         "meta",
          //         "tiktok"
          //       ],
          //       "spend": "842.1000",
          //       "ipm": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "hook_rate": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "impressions": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "ctr": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "cpm": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "platform_installs": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "platform_cpi": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "campaign_count": 3,
          //       "first_delivery_date": "2026-10-15",
          //       "last_delivery_date": "2026-12-16",
          //       "score": "68.00",
          //       "label": "candidate",
          //       "platform_only": true,
          //       "attributes": [
          //         {
          //           "attribute": "hook_type",
          //           "value": "question",
          //           "source": "naming",
          //           "confidence": "0.950",
          //           "basis": "video_facts",
          //           "evidence": [
          //             {
          //               "at_ms": 400,
          //               "quote": "Sudden slap between two men"
          //             }
          //           ]
          //         }
          //       ],
          //       "preview_url": "https://fb.me/example-preview",
          //       "hook_rate_by_platform": [
          //         {
          //           "platform": "meta",
          //           "hook_rate": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ],
          //       "platform_media": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "platform": "meta",
          //           "ad_account_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "external_ref": "120210000000000001",
          //           "kind": "video",
          //           "thumbnail_url": "https://cdn.example.com/thumbs/ugc-q.jpg",
          //           "link_source": "phash",
          //           "link_confidence": "0.970"
          //         }
          //       ],
          //       "evaluations": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "eval_date": "2026-12-12",
          //           "platform": "meta",
          //           "os": "android",
          //           "cohort_age": "d7",
          //           "formula_version_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "peer_size": 18,
          //           "score": "74.20",
          //           "opportunity": "68.50",
          //           "label": "candidate",
          //           "data_trust": "91.4",
          //           "platform_only": false,
          //           "gates": [
          //             {
          //               "gate": "g2_spend",
          //               "passed": true,
          //               "observed": "3120.4500",
          //               "threshold": "2500"
          //             }
          //           ],
          //           "score_breakdown": [
          //             {
          //               "component": "rev",
          //               "weight": "0.35",
          //               "percentile": "81.5"
          //             }
          //           ]
          //         }
          //       ],
          //       "cohort_curve": [
          //         {
          //           "age": "d7",
          //           "roas": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "ltv": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ],
          //       "velocity": [
          //         {
          //           "date": "2026-12-12",
          //           "metric": "roas_d7",
          //           "value": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "velocity": "0.0120",
          //           "acceleration": "-0.0030"
          //         }
          //       ],
          //       "latest_recommendation": {
          //         "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //         "verdict": "hold",
          //         "status": "shown"
          //       },
          //       "last_synced_at": null,
          //       "delivery": {
          //         "impressions": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "link_clicks": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpm": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "ctr": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "platform_installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "revenue_d0": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "roas_d0": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "revenue_dn": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "roas_dn": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "spend": "320.4500",
          //         "cpc": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "ipm": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "platform_cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "hook_rate": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "dn_age": "d7"
          //       },
          //       "campaigns": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "name": "BS_AND_VN_AEO_1212",
          //           "platform": "meta",
          //           "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "app_name": "Bubble Shooter",
          //           "os": "android",
          //           "status": "ACTIVE",
          //           "spend": "120.5000",
          //           "impressions": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ],
          //       "ads": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "external_id": "120210000000000077",
          //           "name": "UGC hook question 9x16 v2 - ad 1",
          //           "status": "ACTIVE",
          //           "campaign_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "campaign_name": "BS_AND_VN_AEO_1212",
          //           "spend": "60.2500"
          //         }
          //       ],
          //       "ai_analysis": {
          //         "model": "gpt-5-mini",
          //         "analyzed_at": "2026-12-15T06:08:58.320Z",
          //         "summary": "Nữ chính bị tát giữa tiệc cưới, rồi tổng tài xuất hiện.",
          //         "raw": {
          //           "prompt_version": "attrs-v2",
          //           "applied_count": 2,
          //           "queued_count": 1,
          //           "discarded_count": 1
          //         }
          //       }
          //     }
          "application/json": components["schemas"]["CreativeDetail"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getCreativeDaily: {
    parameters: {
      query?: {
        // @description Start of the range of the Totals, trend and Cohort curve. Default: 30 days ending today (UTC+7)
        from?: string;
        // @description Required with from
        to?: string;
      };
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "from": "2026-11-17",
          //       "to": "2026-12-16",
          //       "freshness": {
          //         "delivery_synced_at": null,
          //         "cohort_synced_at": null
          //       },
          //       "totals": {
          //         "impressions": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "link_clicks": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpm": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "ctr": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "platform_installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "revenue_d0": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "roas_d0": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "revenue_dn": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "roas_dn": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "spend": "320.4500",
          //         "cpc": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "ipm": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "platform_cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "hook_rate": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "dn_age": "d7"
          //       },
          //       "cohort_ages": [
          //         {
          //           "age": "d3",
          //           "install_days": 11,
          //           "revenue": {
          //             "ad": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "iap": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "sub": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "counted": {
          //               "value": "1.2345",
          //               "pending": false
          //             }
          //           }
          //         }
          //       ],
          //       "days": [
          //         {
          //           "impressions": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "link_clicks": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "cpm": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "ctr": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "installs": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "platform_installs": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "cpi": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "revenue_d0": {
          //             "ad": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "iap": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "sub": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "counted": {
          //               "value": "1.2345",
          //               "pending": false
          //             }
          //           },
          //           "roas_d0": {
          //             "ad": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "iap": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "sub": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "counted": {
          //               "value": "1.2345",
          //               "pending": false
          //             }
          //           },
          //           "revenue_dn": {
          //             "ad": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "iap": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "sub": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "counted": {
          //               "value": "1.2345",
          //               "pending": false
          //             }
          //           },
          //           "roas_dn": {
          //             "ad": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "iap": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "sub": {
          //               "value": "1.2345",
          //               "pending": false
          //             },
          //             "counted": {
          //               "value": "1.2345",
          //               "pending": false
          //             }
          //           },
          //           "spend": "320.4500",
          //           "cpc": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "ipm": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "platform_cpi": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "hook_rate": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "dn_age": "d7",
          //           "date": "2026-12-12"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["DailyReport"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  splitCreative: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreativeSplitRequest"];
      };
    };
    responses: {
      // @description Success
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "display_name": "UGC hook question 9x16 v2",
          //       "kind": "video",
          //       "thumbnail_url": "https://cdn.example.com/thumbs/ugc-q.jpg",
          //       "platforms": [
          //         "meta",
          //         "tiktok"
          //       ],
          //       "spend": "842.1000",
          //       "ipm": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "hook_rate": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "impressions": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "ctr": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "cpm": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "platform_installs": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "platform_cpi": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "campaign_count": 3,
          //       "first_delivery_date": "2026-10-15",
          //       "last_delivery_date": "2026-12-16",
          //       "score": "68.00",
          //       "label": "candidate",
          //       "platform_only": true,
          //       "attributes": [
          //         {
          //           "attribute": "hook_type",
          //           "value": "question",
          //           "source": "naming",
          //           "confidence": "0.950",
          //           "basis": "video_facts",
          //           "evidence": [
          //             {
          //               "at_ms": 400,
          //               "quote": "Sudden slap between two men"
          //             }
          //           ]
          //         }
          //       ],
          //       "preview_url": "https://fb.me/example-preview",
          //       "hook_rate_by_platform": [
          //         {
          //           "platform": "meta",
          //           "hook_rate": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ],
          //       "platform_media": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "platform": "meta",
          //           "ad_account_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "external_ref": "120210000000000001",
          //           "kind": "video",
          //           "thumbnail_url": "https://cdn.example.com/thumbs/ugc-q.jpg",
          //           "link_source": "phash",
          //           "link_confidence": "0.970"
          //         }
          //       ],
          //       "evaluations": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "eval_date": "2026-12-12",
          //           "platform": "meta",
          //           "os": "android",
          //           "cohort_age": "d7",
          //           "formula_version_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "peer_size": 18,
          //           "score": "74.20",
          //           "opportunity": "68.50",
          //           "label": "candidate",
          //           "data_trust": "91.4",
          //           "platform_only": false,
          //           "gates": [
          //             {
          //               "gate": "g2_spend",
          //               "passed": true,
          //               "observed": "3120.4500",
          //               "threshold": "2500"
          //             }
          //           ],
          //           "score_breakdown": [
          //             {
          //               "component": "rev",
          //               "weight": "0.35",
          //               "percentile": "81.5"
          //             }
          //           ]
          //         }
          //       ],
          //       "cohort_curve": [
          //         {
          //           "age": "d7",
          //           "roas": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "ltv": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ],
          //       "velocity": [
          //         {
          //           "date": "2026-12-12",
          //           "metric": "roas_d7",
          //           "value": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "velocity": "0.0120",
          //           "acceleration": "-0.0030"
          //         }
          //       ],
          //       "latest_recommendation": {
          //         "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //         "verdict": "hold",
          //         "status": "shown"
          //       },
          //       "last_synced_at": null,
          //       "delivery": {
          //         "impressions": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "link_clicks": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpm": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "ctr": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "platform_installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "revenue_d0": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "roas_d0": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "revenue_dn": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "roas_dn": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "spend": "320.4500",
          //         "cpc": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "ipm": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "platform_cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "hook_rate": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "dn_age": "d7"
          //       },
          //       "campaigns": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "name": "BS_AND_VN_AEO_1212",
          //           "platform": "meta",
          //           "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "app_name": "Bubble Shooter",
          //           "os": "android",
          //           "status": "ACTIVE",
          //           "spend": "120.5000",
          //           "impressions": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ],
          //       "ads": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "external_id": "120210000000000077",
          //           "name": "UGC hook question 9x16 v2 - ad 1",
          //           "status": "ACTIVE",
          //           "campaign_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "campaign_name": "BS_AND_VN_AEO_1212",
          //           "spend": "60.2500"
          //         }
          //       ],
          //       "ai_analysis": {
          //         "model": "gpt-5-mini",
          //         "analyzed_at": "2026-12-15T06:08:58.320Z",
          //         "summary": "Nữ chính bị tát giữa tiệc cưới, rồi tổng tài xuất hiện.",
          //         "raw": {
          //           "prompt_version": "attrs-v2",
          //           "applied_count": 2,
          //           "queued_count": 1,
          //           "discarded_count": 1
          //         }
          //       }
          //     }
          "application/json": components["schemas"]["CreativeDetail"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  mergeCreatives: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreativeMergeRequest"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "display_name": "UGC hook question 9x16 v2",
          //       "kind": "video",
          //       "thumbnail_url": "https://cdn.example.com/thumbs/ugc-q.jpg",
          //       "platforms": [
          //         "meta",
          //         "tiktok"
          //       ],
          //       "spend": "842.1000",
          //       "ipm": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "hook_rate": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "impressions": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "ctr": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "cpm": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "platform_installs": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "platform_cpi": {
          //         "value": "1.2345",
          //         "pending": false
          //       },
          //       "campaign_count": 3,
          //       "first_delivery_date": "2026-10-15",
          //       "last_delivery_date": "2026-12-16",
          //       "score": "68.00",
          //       "label": "candidate",
          //       "platform_only": true,
          //       "attributes": [
          //         {
          //           "attribute": "hook_type",
          //           "value": "question",
          //           "source": "naming",
          //           "confidence": "0.950",
          //           "basis": "video_facts",
          //           "evidence": [
          //             {
          //               "at_ms": 400,
          //               "quote": "Sudden slap between two men"
          //             }
          //           ]
          //         }
          //       ],
          //       "preview_url": "https://fb.me/example-preview",
          //       "hook_rate_by_platform": [
          //         {
          //           "platform": "meta",
          //           "hook_rate": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ],
          //       "platform_media": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "platform": "meta",
          //           "ad_account_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "external_ref": "120210000000000001",
          //           "kind": "video",
          //           "thumbnail_url": "https://cdn.example.com/thumbs/ugc-q.jpg",
          //           "link_source": "phash",
          //           "link_confidence": "0.970"
          //         }
          //       ],
          //       "evaluations": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "eval_date": "2026-12-12",
          //           "platform": "meta",
          //           "os": "android",
          //           "cohort_age": "d7",
          //           "formula_version_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "peer_size": 18,
          //           "score": "74.20",
          //           "opportunity": "68.50",
          //           "label": "candidate",
          //           "data_trust": "91.4",
          //           "platform_only": false,
          //           "gates": [
          //             {
          //               "gate": "g2_spend",
          //               "passed": true,
          //               "observed": "3120.4500",
          //               "threshold": "2500"
          //             }
          //           ],
          //           "score_breakdown": [
          //             {
          //               "component": "rev",
          //               "weight": "0.35",
          //               "percentile": "81.5"
          //             }
          //           ]
          //         }
          //       ],
          //       "cohort_curve": [
          //         {
          //           "age": "d7",
          //           "roas": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "ltv": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ],
          //       "velocity": [
          //         {
          //           "date": "2026-12-12",
          //           "metric": "roas_d7",
          //           "value": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "velocity": "0.0120",
          //           "acceleration": "-0.0030"
          //         }
          //       ],
          //       "latest_recommendation": {
          //         "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //         "verdict": "hold",
          //         "status": "shown"
          //       },
          //       "last_synced_at": null,
          //       "delivery": {
          //         "impressions": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "link_clicks": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpm": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "ctr": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "platform_installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "revenue_d0": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "roas_d0": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "revenue_dn": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "roas_dn": {
          //           "ad": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "iap": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "sub": {
          //             "value": "1.2345",
          //             "pending": false
          //           },
          //           "counted": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         },
          //         "spend": "320.4500",
          //         "cpc": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "ipm": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "platform_cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "hook_rate": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "dn_age": "d7"
          //       },
          //       "campaigns": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "name": "BS_AND_VN_AEO_1212",
          //           "platform": "meta",
          //           "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "app_name": "Bubble Shooter",
          //           "os": "android",
          //           "status": "ACTIVE",
          //           "spend": "120.5000",
          //           "impressions": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ],
          //       "ads": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "external_id": "120210000000000077",
          //           "name": "UGC hook question 9x16 v2 - ad 1",
          //           "status": "ACTIVE",
          //           "campaign_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "campaign_name": "BS_AND_VN_AEO_1212",
          //           "spend": "60.2500"
          //         }
          //       ],
          //       "ai_analysis": {
          //         "model": "gpt-5-mini",
          //         "analyzed_at": "2026-12-15T06:08:58.320Z",
          //         "summary": "Nữ chính bị tát giữa tiệc cưới, rồi tổng tài xuất hiện.",
          //         "raw": {
          //           "prompt_version": "attrs-v2",
          //           "applied_count": 2,
          //           "queued_count": 1,
          //           "discarded_count": 1
          //         }
          //       }
          //     }
          "application/json": components["schemas"]["CreativeDetail"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getCreativeSummary: {
    parameters: {
      query: {
        app_id?: string;
        from: string;
        os?: components["schemas"]["Os"];
        platform?: string;
        to: string;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "creatives": 6885,
          //       "with_ai_attributes": 412,
          //       "multi_campaign": 2523,
          //       "latest_delivery_date": "2026-12-12"
          //     }
          "application/json": components["schemas"]["CreativeSummary"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listCredentials: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "provider": "meta",
          //           "kind": "system_user_token",
          //           "label": "Meta system user",
          //           "status": "active",
          //           "last_error_code": null,
          //           "last_error_at": null,
          //           "rotated_at": null,
          //           "created_at": "2026-12-13T09:15:00+07:00"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["CredentialList"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  createCredential: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CredentialInput"];
      };
    };
    responses: {
      // @description Success
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "provider": "meta",
          //       "kind": "system_user_token",
          //       "label": "Meta system user",
          //       "status": "active",
          //       "last_error_code": null,
          //       "last_error_at": null,
          //       "rotated_at": null,
          //       "created_at": "2026-12-13T09:15:00+07:00"
          //     }
          "application/json": components["schemas"]["Credential"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  replaceCredential: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CredentialInput"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "provider": "meta",
          //       "kind": "system_user_token",
          //       "label": "Meta system user",
          //       "status": "active",
          //       "last_error_code": null,
          //       "last_error_at": null,
          //       "rotated_at": null,
          //       "created_at": "2026-12-13T09:15:00+07:00"
          //     }
          "application/json": components["schemas"]["Credential"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  deleteCredential: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description No content
      204: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  updateCredential: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CredentialUpdate"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "provider": "meta",
          //       "kind": "system_user_token",
          //       "label": "Meta system user",
          //       "status": "active",
          //       "last_error_code": null,
          //       "last_error_at": null,
          //       "rotated_at": null,
          //       "created_at": "2026-12-13T09:15:00+07:00"
          //     }
          "application/json": components["schemas"]["Credential"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listDataHealthAlerts: {
    parameters: {
      query?: {
        // @description Opaque cursor from next_cursor of the previous page
        cursor?: string;
        kind?: components["schemas"]["DataHealthAlertKind"];
        limit?: number;
        status?: components["schemas"]["DataHealthAlertStatus"];
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "kind": "unmapped_campaign",
          //           "ref": {
          //             "campaign_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
          //           },
          //           "status": "open",
          //           "created_at": "2026-12-13T09:15:00+07:00"
          //         }
          //       ],
          //       "next_cursor": null
          //     }
          "application/json": components["schemas"]["DataHealthAlertPage"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listAnomalyHolds: {
    parameters: {
      query?: {
        ad_account_id?: string;
        // @description Opaque cursor from next_cursor of the previous page
        cursor?: string;
        limit?: number;
        platform?: string;
        status?: components["schemas"]["AnomalyHoldStatus"];
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "platform": "meta",
          //           "ad_account_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "reporting_date": "2026-12-12",
          //           "reporting_hour": 9,
          //           "rule": "SPEND_SPIKE",
          //           "observed": "5120.0000",
          //           "baseline": "640.0000",
          //           "status": "open",
          //           "resolved_by": null,
          //           "created_at": "2026-12-13T09:15:00+07:00"
          //         }
          //       ],
          //       "next_cursor": null
          //     }
          "application/json": components["schemas"]["AnomalyHoldPage"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  releaseAnomalyHold: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "platform": "meta",
          //       "ad_account_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "reporting_date": "2026-12-12",
          //       "reporting_hour": 9,
          //       "rule": "SPEND_SPIKE",
          //       "observed": "5120.0000",
          //       "baseline": "640.0000",
          //       "status": "open",
          //       "resolved_by": null,
          //       "created_at": "2026-12-13T09:15:00+07:00"
          //     }
          "application/json": components["schemas"]["AnomalyHold"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listFreshness: {
    parameters: {
      query?: {
        ad_account_id?: string;
        // @description Opaque cursor from next_cursor of the previous page
        cursor?: string;
        limit?: number;
        platform?: string;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "platform": "meta",
          //           "ad_account_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "ad_account_name": "LT Games VN 01",
          //           "latest_ok_date": "2026-12-18",
          //           "latest_ok_hour": 23,
          //           "last_synced_at": null,
          //           "rate_limited_until": null,
          //           "pull_blocked_by": "credential_error"
          //         }
          //       ],
          //       "next_cursor": null
          //     }
          "application/json": components["schemas"]["FreshnessPage"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listGaps: {
    parameters: {
      query?: {
        ad_account_id?: string;
        // @description Opaque cursor from next_cursor of the previous page
        cursor?: string;
        limit?: number;
        platform?: string;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "platform": "meta",
          //           "ad_account_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "ad_account_name": "LT Games VN 01",
          //           "reporting_date": "2026-12-12",
          //           "reporting_hour": 13,
          //           "kind": "delivery",
          //           "status": "gap_retrying",
          //           "last_synced_at": null
          //         }
          //       ],
          //       "next_cursor": null
          //     }
          "application/json": components["schemas"]["GapPage"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listKeyUsage: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "type": "platform",
          //           "provider": "meta",
          //           "label": "Meta system user",
          //           "status": "active",
          //           "last_error_code": null,
          //           "cooldown_until": null,
          //           "counted_from": "2026-12-12",
          //           "requests_today": 1240,
          //           "requests_yesterday": 1812,
          //           "requests_last_7_days": 12480
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["KeyUsageList"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getKeyRequestDays: {
    parameters: {
      query?: {
        days?: number;
      };
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "counted_from": "2026-12-12",
          //       "days": [
          //         {
          //           "date": "2026-12-12",
          //           "requests": 1240
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["KeyRequestDays"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  runReconciliation: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["ReconcileRequest"];
      };
    };
    responses: {
      // @description Success
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "status": "queued"
          //     }
          "application/json": components["schemas"]["ReconcileQueued"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getReconciliationSummary: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "last_run_at": null,
          //       "last_failed_at": null,
          //       "last_error": null,
          //       "suspect_hours": 3
          //     }
          "application/json": components["schemas"]["ReconciliationSummary"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getDataHealthSummary: {
    parameters: {
      query?: {
        platform?: string;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "counts": {
          //         "gap": 20,
          //         "anomaly": 0,
          //         "orphan_campaign": 1419,
          //         "untracked_account": 0,
          //         "unmapped_campaign": 581,
          //         "enrichment_down": 0,
          //         "fx_provisional": 0,
          //         "app_mapping_conflict": 0,
          //         "credential_error": 0,
          //         "ai_key_error": 0
          //       }
          //     }
          "application/json": components["schemas"]["DataHealthSummary"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  syncHours: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["HourSyncRequest"];
      };
    };
    responses: {
      // @description Success
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "status": "queued"
          //     }
          "application/json": components["schemas"]["HourSyncQueued"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listFormulaVersions: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "os": "android",
          //           "weights": {
          //             "rev": "0.35",
          //             "acq": "0.20",
          //             "conv": "0.15",
          //             "ret": "0.10",
          //             "stab": "0.10",
          //             "trust": "0.10"
          //           },
          //           "thresholds": {
          //             "winner_min_days_android": 7,
          //             "winner_min_days_ios": 10,
          //             "winner_min_spend_usd": "2500",
          //             "winner_min_installs": 400,
          //             "min_coverage": "90",
          //             "min_data_trust": "82",
          //             "min_good_time_ratio": "68",
          //             "good_score": "70"
          //           },
          //           "status": "active",
          //           "created_by": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "activated_at": null
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["FormulaVersionList"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  createFormulaVersion: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["FormulaVersionInput"];
      };
    };
    responses: {
      // @description Success
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "os": "android",
          //       "weights": {
          //         "rev": "0.35",
          //         "acq": "0.20",
          //         "conv": "0.15",
          //         "ret": "0.10",
          //         "stab": "0.10",
          //         "trust": "0.10"
          //       },
          //       "thresholds": {
          //         "winner_min_days_android": 7,
          //         "winner_min_days_ios": 10,
          //         "winner_min_spend_usd": "2500",
          //         "winner_min_installs": 400,
          //         "min_coverage": "90",
          //         "min_data_trust": "82",
          //         "min_good_time_ratio": "68",
          //         "good_score": "70"
          //       },
          //       "status": "active",
          //       "created_by": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "activated_at": null
          //     }
          "application/json": components["schemas"]["FormulaVersion"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  activateFormulaVersion: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "os": "android",
          //       "weights": {
          //         "rev": "0.35",
          //         "acq": "0.20",
          //         "conv": "0.15",
          //         "ret": "0.10",
          //         "stab": "0.10",
          //         "trust": "0.10"
          //       },
          //       "thresholds": {
          //         "winner_min_days_android": 7,
          //         "winner_min_days_ios": 10,
          //         "winner_min_spend_usd": "2500",
          //         "winner_min_installs": 400,
          //         "min_coverage": "90",
          //         "min_data_trust": "82",
          //         "min_good_time_ratio": "68",
          //         "good_score": "70"
          //       },
          //       "status": "active",
          //       "created_by": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "activated_at": null
          //     }
          "application/json": components["schemas"]["FormulaVersion"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listFxRates: {
    parameters: {
      query: {
        from: string;
        source_currency?: string;
        to: string;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "rate_date": "2026-12-12",
          //           "source_currency": "USD",
          //           "target_currency": "VND",
          //           "rate": "25420.0000",
          //           "provider": "vietcombank",
          //           "is_override": false,
          //           "provisional": false,
          //           "fetched_at": "2026-12-13T09:15:00+07:00"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["FxRateList"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  overrideFxRate: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        date: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["FxRateOverride"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "rate_date": "2026-12-12",
          //       "source_currency": "USD",
          //       "target_currency": "VND",
          //       "rate": "25420.0000",
          //       "provider": "vietcombank",
          //       "is_override": false,
          //       "provisional": false,
          //       "fetched_at": "2026-12-13T09:15:00+07:00"
          //     }
          "application/json": components["schemas"]["FxRate"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listInsights: {
    parameters: {
      query?: {
        app_id?: string;
        // @description Opaque cursor from next_cursor of the previous page
        cursor?: string;
        limit?: number;
        status?: components["schemas"]["InsightStatus"];
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "status": "proposed",
          //           "scope": {
          //             "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //             "os": "android",
          //             "platform": "meta"
          //           },
          //           "statement_code": "ATTRIBUTE_LIFT_HIGH",
          //           "params": {
          //             "attribute": "hook_type",
          //             "value": "question",
          //             "lift": "1.42"
          //           },
          //           "evidence_lift_ids": [
          //             "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
          //           ],
          //           "ai_text_vi": "Hook dạng câu hỏi có Win Rate cao hơn 1,42 lần.",
          //           "reviewed_by": null,
          //           "reviewed_at": null,
          //           "created_at": "2026-12-13T09:15:00+07:00"
          //         }
          //       ],
          //       "next_cursor": null
          //     }
          "application/json": components["schemas"]["InsightPage"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  reviewInsight: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["InsightReview"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "status": "proposed",
          //       "scope": {
          //         "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //         "os": "android",
          //         "platform": "meta"
          //       },
          //       "statement_code": "ATTRIBUTE_LIFT_HIGH",
          //       "params": {
          //         "attribute": "hook_type",
          //         "value": "question",
          //         "lift": "1.42"
          //       },
          //       "evidence_lift_ids": [
          //         "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
          //       ],
          //       "ai_text_vi": "Hook dạng câu hỏi có Win Rate cao hơn 1,42 lần.",
          //       "reviewed_by": null,
          //       "reviewed_at": null,
          //       "created_at": "2026-12-13T09:15:00+07:00"
          //     }
          "application/json": components["schemas"]["Insight"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listLift: {
    parameters: {
      query?: {
        app_id?: string;
        attribute?: string;
        basis?: components["schemas"]["LiftBasis"];
        os?: components["schemas"]["Os"];
        platform?: string;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "computed_on": "2026-12-12",
          //           "basis": "mmp",
          //           "app_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "os": "android",
          //           "platform": "meta",
          //           "cohort_age": "d7",
          //           "attribute": "hook_type",
          //           "value": "question",
          //           "with_n": 34,
          //           "without_n": 112,
          //           "win_rate_with": "0.3235",
          //           "win_rate_without": "0.2277",
          //           "lift": "1.4207",
          //           "ci_low": "1.0512",
          //           "ci_high": "1.9204"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["LiftList"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listLlmKeys: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "provider": "gemini",
          //           "label": "Gemini chính",
          //           "key_last4": "a1b2",
          //           "model": "gemini-2.5-flash",
          //           "status": "active",
          //           "cooldown_until": null,
          //           "last_error_code": null,
          //           "last_tested_at": null,
          //           "rpm_limit": 60,
          //           "tpm_limit": 1000000,
          //           "rpd_limit": 1500,
          //           "used_today": 12,
          //           "created_at": "2026-12-13T09:15:00+07:00",
          //           "updated_at": "2026-12-13T09:15:00+07:00"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["LlmKeyList"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  createLlmKey: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["LlmKeyInput"];
      };
    };
    responses: {
      // @description Success
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "provider": "gemini",
          //       "label": "Gemini chính",
          //       "key_last4": "a1b2",
          //       "model": "gemini-2.5-flash",
          //       "status": "active",
          //       "cooldown_until": null,
          //       "last_error_code": null,
          //       "last_tested_at": null,
          //       "rpm_limit": 60,
          //       "tpm_limit": 1000000,
          //       "rpd_limit": 1500,
          //       "used_today": 12,
          //       "created_at": "2026-12-13T09:15:00+07:00",
          //       "updated_at": "2026-12-13T09:15:00+07:00"
          //     }
          "application/json": components["schemas"]["LlmKey"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  deleteLlmKey: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description No content
      204: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  updateLlmKey: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["LlmKeyUpdate"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "provider": "gemini",
          //       "label": "Gemini chính",
          //       "key_last4": "a1b2",
          //       "model": "gemini-2.5-flash",
          //       "status": "active",
          //       "cooldown_until": null,
          //       "last_error_code": null,
          //       "last_tested_at": null,
          //       "rpm_limit": 60,
          //       "tpm_limit": 1000000,
          //       "rpd_limit": 1500,
          //       "used_today": 12,
          //       "created_at": "2026-12-13T09:15:00+07:00",
          //       "updated_at": "2026-12-13T09:15:00+07:00"
          //     }
          "application/json": components["schemas"]["LlmKey"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  replaceLlmKeySecret: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["LlmKeySecretInput"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "provider": "gemini",
          //       "label": "Gemini chính",
          //       "key_last4": "a1b2",
          //       "model": "gemini-2.5-flash",
          //       "status": "active",
          //       "cooldown_until": null,
          //       "last_error_code": null,
          //       "last_tested_at": null,
          //       "rpm_limit": 60,
          //       "tpm_limit": 1000000,
          //       "rpd_limit": 1500,
          //       "used_today": 12,
          //       "created_at": "2026-12-13T09:15:00+07:00",
          //       "updated_at": "2026-12-13T09:15:00+07:00"
          //     }
          "application/json": components["schemas"]["LlmKey"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  testLlmKey: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "provider": "gemini",
          //       "label": "Gemini chính",
          //       "key_last4": "a1b2",
          //       "model": "gemini-2.5-flash",
          //       "status": "active",
          //       "cooldown_until": null,
          //       "last_error_code": null,
          //       "last_tested_at": null,
          //       "rpm_limit": 60,
          //       "tpm_limit": 1000000,
          //       "rpd_limit": 1500,
          //       "used_today": 12,
          //       "created_at": "2026-12-13T09:15:00+07:00",
          //       "updated_at": "2026-12-13T09:15:00+07:00"
          //     }
          "application/json": components["schemas"]["LlmKey"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  testLlmKeyDraft: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["LlmKeyDraftTestInput"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "ok": true
          //     }
          "application/json": components["schemas"]["LlmKeyDraftTestResult"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listNamingConventions: {
    parameters: {
      query?: {
        ad_account_id?: string;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "ad_account_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "version": 3,
          //           "separator": "_",
          //           "fields": [
          //             {
          //               "attribute": "concept",
          //               "position": 2
          //             }
          //           ],
          //           "status": "active",
          //           "created_at": "2026-12-13T09:15:00+07:00"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["NamingConventionList"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  createNamingConvention: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["NamingConventionInput"];
      };
    };
    responses: {
      // @description Success
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "ad_account_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "version": 3,
          //       "separator": "_",
          //       "fields": [
          //         {
          //           "attribute": "concept",
          //           "position": 2
          //         }
          //       ],
          //       "status": "active",
          //       "created_at": "2026-12-13T09:15:00+07:00"
          //     }
          "application/json": components["schemas"]["NamingConvention"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  previewNamingConvention: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["NamingPreviewRequest"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "matched": true,
          //       "attributes": {
          //         "concept": "hook-question"
          //       }
          //     }
          "application/json": components["schemas"]["NamingPreview"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getOverview: {
    parameters: {
      query: {
        app?: string;
        from: string;
        os?: components["schemas"]["OsFilter"];
        platform?: string;
        to: string;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "kpis": {
          //         "spend": "48210.5500",
          //         "installs": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "cpi": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "roas_d7": {
          //           "value": "1.2345",
          //           "pending": false
          //         },
          //         "winners": 12,
          //         "data_trust": "91.4"
          //       },
          //       "daily": [
          //         {
          //           "date": "2026-12-12",
          //           "spend": "1620.3300",
          //           "roas_d7": {
          //             "value": "1.2345",
          //             "pending": false
          //           }
          //         }
          //       ],
          //       "by_platform": [
          //         {
          //           "platform": "meta",
          //           "spend": "30120.1000"
          //         }
          //       ],
          //       "recent_label_changes": [
          //         {
          //           "level": "campaign",
          //           "subject_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "name": "BS_AND_VN_AEO_1212",
          //           "from_label": "candidate",
          //           "to_label": "candidate",
          //           "changed_on": "2026-12-12"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["Overview"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listPermissions: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "key": "campaigns.view",
          //           "feature": "campaigns",
          //           "action": "view",
          //           "sensitive": false
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["PermissionList"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  requestRecommendation: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["RecommendationRequest"];
      };
    };
    responses: {
      // @description Success
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "evaluation_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "verdict": "hold",
          //       "verifier_result": "passed",
          //       "claims": [
          //         {
          //           "text_vi": "ROAS D7 đạt 0,42, cao hơn 81% Peer Group.",
          //           "evidence_ids": [
          //             "E1",
          //             "E3"
          //           ]
          //         }
          //       ],
          //       "counter_evidence": [
          //         {
          //           "text_vi": "ROAS D7 đạt 0,42, cao hơn 81% Peer Group.",
          //           "evidence_ids": [
          //             "E1",
          //             "E3"
          //           ]
          //         }
          //       ],
          //       "actions": [
          //         {
          //           "action": "increase_budget_20",
          //           "evidence_ids": [
          //             "E1"
          //           ]
          //         }
          //       ],
          //       "status": "shown",
          //       "decided_by": null,
          //       "created_at": "2026-12-13T09:15:00+07:00"
          //     }
          "application/json": components["schemas"]["Recommendation"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  decideRecommendation: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["RecommendationDecision"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "evaluation_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "verdict": "hold",
          //       "verifier_result": "passed",
          //       "claims": [
          //         {
          //           "text_vi": "ROAS D7 đạt 0,42, cao hơn 81% Peer Group.",
          //           "evidence_ids": [
          //             "E1",
          //             "E3"
          //           ]
          //         }
          //       ],
          //       "counter_evidence": [
          //         {
          //           "text_vi": "ROAS D7 đạt 0,42, cao hơn 81% Peer Group.",
          //           "evidence_ids": [
          //             "E1",
          //             "E3"
          //           ]
          //         }
          //       ],
          //       "actions": [
          //         {
          //           "action": "increase_budget_20",
          //           "evidence_ids": [
          //             "E1"
          //           ]
          //         }
          //       ],
          //       "status": "shown",
          //       "decided_by": null,
          //       "created_at": "2026-12-13T09:15:00+07:00"
          //     }
          "application/json": components["schemas"]["Recommendation"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listRoles: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "name": "analyst",
          //           "level": "member",
          //           "require_2fa": false,
          //           "permissions": [
          //             "overview.view",
          //             "campaigns.view"
          //           ],
          //           "user_count": 4,
          //           "is_system": false
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["RoleList"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  createRole: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["RoleInput"];
      };
    };
    responses: {
      // @description Success
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "name": "analyst",
          //       "level": "member",
          //       "require_2fa": false,
          //       "permissions": [
          //         "overview.view",
          //         "campaigns.view"
          //       ],
          //       "user_count": 4,
          //       "is_system": false
          //     }
          "application/json": components["schemas"]["Role"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  updateRole: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["RoleInput"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "name": "analyst",
          //       "level": "member",
          //       "require_2fa": false,
          //       "permissions": [
          //         "overview.view",
          //         "campaigns.view"
          //       ],
          //       "user_count": 4,
          //       "is_system": false
          //     }
          "application/json": components["schemas"]["Role"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  deleteRole: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description No content
      204: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getSecuritySettings: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "require_2fa_all": false,
          //       "session_idle_minutes": 720,
          //       "lockout_attempts": 5,
          //       "lockout_minutes": 15
          //     }
          "application/json": components["schemas"]["SecuritySettings"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  updateSecuritySettings: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["SecuritySettings"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "require_2fa_all": false,
          //       "session_idle_minutes": 720,
          //       "lockout_attempts": 5,
          //       "lockout_minutes": 15
          //     }
          "application/json": components["schemas"]["SecuritySettings"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listTeams: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "name": "Puzzle",
          //           "leaders": [
          //             {
          //               "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //               "email": "analyst@lutech.vn",
          //               "display_name": "Minh Anh"
          //             }
          //           ],
          //           "members": [
          //             {
          //               "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //               "email": "analyst@lutech.vn",
          //               "display_name": "Minh Anh"
          //             }
          //           ]
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["TeamList"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  createTeam: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["TeamInput"];
      };
    };
    responses: {
      // @description Success
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "name": "Puzzle",
          //       "leaders": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "email": "analyst@lutech.vn",
          //           "display_name": "Minh Anh"
          //         }
          //       ],
          //       "members": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "email": "analyst@lutech.vn",
          //           "display_name": "Minh Anh"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["Team"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  updateTeam: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["TeamInput"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "name": "Puzzle",
          //       "leaders": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "email": "analyst@lutech.vn",
          //           "display_name": "Minh Anh"
          //         }
          //       ],
          //       "members": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "email": "analyst@lutech.vn",
          //           "display_name": "Minh Anh"
          //         }
          //       ]
          //     }
          "application/json": components["schemas"]["Team"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  deleteTeam: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description No content
      204: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listUnmappedCampaigns: {
    parameters: {
      query?: {
        // @description Opaque cursor from next_cursor of the previous page
        cursor?: string;
        limit?: number;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "platform": "meta",
          //           "name": "BS_AND_VN_AEO_1212",
          //           "ad_account_name": "LT Games VN 01"
          //         }
          //       ],
          //       "next_cursor": null,
          //       "total": 42
          //     }
          "application/json": components["schemas"]["UnmappedCampaignPage"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  listUsers: {
    parameters: {
      query?: {
        // @description Opaque cursor from next_cursor of the previous page
        cursor?: string;
        limit?: number;
        // @description Search by email or name
        q?: string;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "items": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "email": "analyst@lutech.vn",
          //           "display_name": "Minh Anh",
          //           "status": "active",
          //           "role_ids": [
          //             "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
          //           ],
          //           "role_level": "member",
          //           "teams": [
          //             {
          //               "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //               "name": "Puzzle"
          //             }
          //           ],
          //           "two_factor_enabled": true,
          //           "app_scope": {
          //             "all": false,
          //             "app_ids": [
          //               "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
          //             ]
          //           },
          //           "last_login_at": null
          //         }
          //       ],
          //       "next_cursor": null
          //     }
          "application/json": components["schemas"]["UserPage"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  createUser: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UserCreate"];
      };
    };
    responses: {
      // @description Success
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "email": "analyst@lutech.vn",
          //       "display_name": "Minh Anh",
          //       "status": "active",
          //       "role_ids": [
          //         "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
          //       ],
          //       "role_level": "member",
          //       "teams": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "name": "Puzzle"
          //         }
          //       ],
          //       "two_factor_enabled": true,
          //       "app_scope": {
          //         "all": false,
          //         "app_ids": [
          //           "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
          //         ]
          //       },
          //       "last_login_at": null
          //     }
          "application/json": components["schemas"]["User"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  deleteUser: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description No content
      204: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  updateUser: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UserUpdate"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "email": "analyst@lutech.vn",
          //       "display_name": "Minh Anh",
          //       "status": "active",
          //       "role_ids": [
          //         "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
          //       ],
          //       "role_level": "member",
          //       "teams": [
          //         {
          //           "id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //           "name": "Puzzle"
          //         }
          //       ],
          //       "two_factor_enabled": true,
          //       "app_scope": {
          //         "all": false,
          //         "app_ids": [
          //           "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
          //         ]
          //       },
          //       "last_login_at": null
          //     }
          "application/json": components["schemas"]["User"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  updateUserAppScope: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["AppScope"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "all": false,
          //       "app_ids": [
          //         "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
          //       ],
          //       "user_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"
          //     }
          "application/json": components["schemas"]["UserAppScope"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  getUserOverrides: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "grant": [
          //         "insights.review"
          //       ],
          //       "revoke": [
          //         "creatives.merge_split"
          //       ],
          //       "user_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "effective_permissions": [
          //         "overview.view",
          //         "insights.review"
          //       ]
          //     }
          "application/json": components["schemas"]["UserOverrides"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
  updateUserOverrides: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["PermissionOverrides"];
      };
    };
    responses: {
      // @description Success
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "grant": [
          //         "insights.review"
          //       ],
          //       "revoke": [
          //         "creatives.merge_split"
          //       ],
          //       "user_id": "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
          //       "effective_permissions": [
          //         "overview.view",
          //         "insights.review"
          //       ]
          //     }
          "application/json": components["schemas"]["UserOverrides"];
        };
      };
      // @description Error: { code, params }
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          // @example {
          //       "code": "VALIDATION_FAILED",
          //       "params": {
          //         "field": "email"
          //       }
          //     }
          "application/json": components["schemas"]["ErrorResponse"];
        };
      };
    };
  };
}
