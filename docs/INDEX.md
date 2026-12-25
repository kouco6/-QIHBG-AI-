> 本文件由 `node scripts/check_generated_docs.mjs --write` 自动生成，请勿手改。

# 核心源码速查

按业务页查[模块索引](MODULES.md)，共享交互组件见[组件与状态](COMPONENTS.md)。
按目录列出直接导出、Python 顶层公开函数与类，或入口职责。标有企划冻结的文件未经用户同意不得修改或迁移。

## backend/

| 文件 | 主要导出或职责 |
| --- | --- |
| [backend/account_initials.py](../backend/account_initials.py) | available_login、dictionary、initials |
| [backend/ai_adapter.py](../backend/ai_adapter.py) | ai、transform |
| [backend/business_contracts.py](../backend/business_contracts.py) | compute_deviation、score_grade、score_ratings、validate_planning_item |
| [backend/competitiveness.py](../backend/competitiveness.py) | CompetitivenessStore、LedgerError |
| [backend/dashboard.py](../backend/dashboard.py) | bucket_start、calendar_range、dashboard_contract、iso_date、month_after、parsed_time、query_dashboard、trend_bins |
| [backend/dashboard_snapshot.py](../backend/dashboard_snapshot.py) | LedgerError、SnapshotLedger、digest、rows、snapshot_dashboard |
| [backend/data_control.py](../backend/data_control.py) | DataControl、future、minutes_text、parse、summarize_content、text |
| [backend/data_control_context.py](../backend/data_control_context.py) | authorized、available、canonicalize、move_to_trash、schema |
| [backend/data_control_maintenance.py](../backend/data_control_maintenance.py) | Maintenance、scrub、tables |
| [backend/dingtalk.py](../backend/dingtalk.py) | Config、DingTalk、DingTalkError、NoRedirect |
| [backend/dingtalk_aitable.py](../backend/dingtalk_aitable.py) | Client、DingTalkError |
| [backend/dingtalk_directory.py](../backend/dingtalk_directory.py) | Directory、ProfileReader、avatar_url、member、migrate_logins、profile_for、read、save_profile、schema、sync、text、with_paths |
| [backend/dingtalk_fetch.py](../backend/dingtalk_fetch.py) | DirectoryFetch |
| [backend/dingtalk_refresh.py](../backend/dingtalk_refresh.py) | ProfileRefresh |
| [backend/dingtalk_sync_jobs.py](../backend/dingtalk_sync_jobs.py) | SyncJobs、handle |
| [backend/dossier_history.py](../backend/dossier_history.py) | check_restore、checkpoint、collect、historical、snapshot、timeline |
| [backend/dossier_library.py](../backend/dossier_library.py) | catalog、collect_library_assets、content、copy_content、create_entry、document、edit_entry、entry、import_empty、install_content、manage、put、seed_project |
| [backend/dossier_material.py](../backend/dossier_material.py) | chapter_text、check_material、current_title、discard_replaced、fingerprint、freeze、frozen_output、link、live_document、meaningful、output、upload_output、version |
| [backend/drawio_assets.py](../backend/drawio_assets.py) | DrawioAssets、digest、install、installed |
| [backend/exhibitions.py](../backend/exhibitions.py) | ExhibitionError、Exhibitions、clean、date_range、import_website、read_xlsx、relationships、safe_url、scale_fields、signature、validate、warnings_for、xml_part |
| [backend/http_server.py](../backend/http_server.py) | Handler、Server |
| [backend/hub_store.py](../backend/hub_store.py) | HubError、HubStore、content_signature_of_bytes、next_patch、normalize_version、parse_update_version、tool_ext、version_key |
| [backend/identity.py](../backend/identity.py) | Identity |
| [backend/knowledge.py](../backend/knowledge.py) | KnowledgeError、KnowledgeStore、route_space |
| [backend/knowledge_ai.py](../backend/knowledge_ai.py) | AiUnavailable、create_draft、get_task、list_tasks、submit |
| [backend/knowledge_ingest.py](../backend/knowledge_ingest.py) | build_final_payload、drain_outbox、enqueue_final、extract_pptx_text、extract_snapshot_sections |
| [backend/knowledge_ledger.py](../backend/knowledge_ledger.py) | render_profile、sync_competitiveness_profiles |
| [backend/management.py](../backend/management.py) | Management、ManagementError、change_analysis、clean、completion、editable_fields、ensure_submitted、field_map、fields、header_map、merge_conflict_message、merge_report、merge_report_blocks、now、previous_period、read_csv、read_docx、read_rows、read_xlsx、remote_text、remote_value、report_blocks、report_diff、report_html、report_period、report_reminder_sections、report_reminder_text、report_text、signature、spec_for、validate、weekly_dataset、with_computed |
| [backend/personnel.py](../backend/personnel.py) | Conflict、account_public、apply、audit、business_summary、denied、encode、events、execute、lookup、member_id、operation_public、prepare、profile_value、read_operation、schema、upsert_member |
| [backend/planning_center.py](../backend/planning_center.py) | PlanningCenter、PlanningCenterError、empty_tiptap、encode_json、new_id、normalize_color_map、normalize_layout_images、normalize_layout_slots、safe_filename、serialized_workflow、stamp、tiptap_extract_first_table、tiptap_to_bullets |
| [backend/planning_center_template.py](../backend/planning_center_template.py) | build_preset_sections |
| [backend/planning_directory_templates.py](../backend/planning_directory_templates.py) | PlanningDirectoryTemplateError、PlanningDirectoryTemplates、build_dynamic_section_catalog、ensure_directory_template_schema、new_id、normalize_sections、resolve_directory_template_for_project、section_stats、stamp |
| [backend/planning_handoff.py](../backend/planning_handoff.py) | HandoffError、apply_receipt、enqueue_handoff、get_handoff、list_pnd_packages、repush_handoff、save_handoff、summary_for_project |
| [backend/planning_projects.py](../backend/planning_projects.py) | ProjectError、Projects、encode、stamp |
| [backend/planning_templates.py](../backend/planning_templates.py) | ResourceReferences、TemplateError、Templates、archive、validate_resources、validators |
| [backend/planning_templates_v2.py](../backend/planning_templates_v2.py) | adapt_css、color_token、migrate_package |
| [backend/ppt_ooxml.py](../backend/ppt_ooxml.py) | PptxError、apply_calibration_ops_to_slide、apply_theme_colors_xml、assign_semantic_keys、build_elastic_zip、build_layout_zip、build_wash_map、classify_layout_and_sections、clean_hex、color_distance、compile_pptx_slide_to_elastic、compose_presentation、compute_structure_contract、create_minimal_base_pptx、extract_header_from_pptx、extract_single_slide_pptx、extract_slide_vector_scene、get_slide_media_asset、hex_to_hls、hex_to_rgb、hue_distance、inspect_and_unpack、is_chromatic、luminance、mix_hex、ordered_slide_parts、parse_elastic_zip、parse_layout_zip、parse_theme_xml、recolor_icon_png_bytes、register_xml_namespaces、replace_shape_text、replace_table_data、resolve_fill_color、rgb_to_hex、sanitize_svg_markup、serialize_xml、shape_box、synthesize_theme、tint_svg_bytes、validate_body_zone_cleanliness、validate_pptx_package、wash_colors_in_root |
| [backend/project_content.py](../backend/project_content.py) | blank_content、validate |
| [backend/research.py](../backend/research.py) | Research、ResearchError、content、encode、pack_version_content、stamp、title、unpack_version_content |
| [backend/research_content.py](../backend/research_content.py) | final_content、has_content、is_instructions、material_node |
| [backend/research_management.py](../backend/research_management.py) | ResearchManagement |
| [backend/research_template.py](../backend/research_template.py) | blank、builtin_nodes、chapter、instruction_callout、metrics、seed、seed_blank、seed_nodes、table |
| [backend/research_templates.py](../backend/research_templates.py) | ResearchTemplateError、ResearchTemplates、new_id、normalize_nodes、stamp |
| [backend/research_transfer.py](../backend/research_transfer.py) | export_archive、import_archive |
| [backend/research_v2.py](../backend/research_v2.py) | DossierError、Dossiers、array、asset、blocks、bullets、chart、decode、demo、encode、fields、integer、referenced_assets、require、stamp、string、uid、validate |
| [backend/research_v2_import.py](../backend/research_v2_import.py) | export_archive、import_archive、remap、unpack |
| [backend/review_schema.py](../backend/review_schema.py) | content_editable、guard、metadata、schema、subject |
| [backend/reviews.py](../backend/reviews.py) | ReviewError、Reviews、reject_dossier、required、summary |
| [backend/runtime.py](../backend/runtime.py) | Settings、workspace_lock |
| [backend/scorecard_assets.py](../backend/scorecard_assets.py) | extract、hydrate、images |
| [backend/scorecard_document.py](../backend/scorecard_document.py) | ScorecardError、blank、check、entities、number、points、shape、text、validate、validate_row、validate_settings |
| [backend/scorecard_example.py](../backend/scorecard_example.py) | soundcard |
| [backend/scorecards.py](../backend/scorecards.py) | Scorecards、encode、metadata |
| [backend/task_dossier_schema.py](../backend/task_dossier_schema.py) | install、verify_storage |
| [backend/task_dossiers.py](../backend/task_dossiers.py) | TaskDossiers、rename_task |
| [backend/task_progress.py](../backend/task_progress.py) | Progress、waiting_days |
| [backend/unified_tasks.py](../backend/unified_tasks.py) | Tasks、freeze_version、is_task、live、pin_publication、writable_minutes |
| [backend/work_overview.py](../backend/work_overview.py) | local_date、readonly、replay、tables、work_overview |

## backend/ · 路由

| 文件 | 主要导出或职责 |
| --- | --- |
| [backend/competitiveness_http.py](../backend/competitiveness_http.py) | handle |
| [backend/data_control_http.py](../backend/data_control_http.py) | binary、client_sync、discard_history_overlay、filter_page、handle、overlay_version、rewrite_resources、service、workbench_proxy |
| [backend/dingtalk_http.py](../backend/dingtalk_http.py) | handle、state_cookie |
| [backend/hub_http.py](../backend/hub_http.py) | handle |
| [backend/knowledge_http.py](../backend/knowledge_http.py) | handle |
| [backend/management_http.py](../backend/management_http.py) | handle |
| [backend/planning_center_http.py](../backend/planning_center_http.py) | handle |
| [backend/planning_directory_templates_http.py](../backend/planning_directory_templates_http.py) | handle |
| [backend/research_http.py](../backend/research_http.py) | handle |
| [backend/research_templates_http.py](../backend/research_templates_http.py) | handle |
| [backend/research_v2_http.py](../backend/research_v2_http.py) | handle |
| [backend/reviews_http.py](../backend/reviews_http.py) | handle、planning_factory |
| [backend/scorecards_http.py](../backend/scorecards_http.py) | access、handle |
| [backend/task_dossiers_http.py](../backend/task_dossiers_http.py) | handle_dossiers |

## backend/template-contract/

| 文件 | 主要导出或职责 |
| --- | --- |
| [backend/template-contract/validators.py](../backend/template-contract/validators.py) | valid_dim01_snapshot、valid_dim02_snapshot、valid_dim02_v1_release、valid_dim02_v1_snapshot、valid_dim03_snapshot、valid_dim04_snapshot、valid_dim_multi_snapshot |

## backend/template-contract/v2-appearance/

| 文件 | 主要导出或职责 |
| --- | --- |
| [backend/template-contract/v2-appearance/fonts.css](../backend/template-contract/v2-appearance/fonts.css) | fonts 样式 |
| [backend/template-contract/v2-appearance/theme.css](../backend/template-contract/v2-appearance/theme.css) | theme 样式 |
| [backend/template-contract/v2-appearance/theme.js](../backend/template-contract/v2-appearance/theme.js) | Platform appearance bridge. Business messages retain their original protocol. |

## scripts/

| 文件 | 主要导出或职责 |
| --- | --- |
| [scripts/audit_ui_tokens.mjs](../scripts/audit_ui_tokens.mjs) | V2.0 Frontend UI Token Audit Gate (Gate 1) |
| [scripts/build.py](../scripts/build.py) | Install locked frontend dependencies if missing and build only the V2 application. |
| [scripts/check.mjs](../scripts/check.mjs) | node scripts/check.mjs [--full] [--base v2.0] (Node >=22.18, Python >=3.12, web dependencies installed) |
| [scripts/check.selftest.mjs](../scripts/check.selftest.mjs) | Run only the affected gates on a disposable local checkout. Never edit the caller's files. |
| [scripts/check_addresses.py](../scripts/check_addresses.py) | Count endpoints without printing query strings, userinfo or any credential values. · hits |
| [scripts/check_baselines.mjs](../scripts/check_baselines.mjs) | 核对可信标签与基线上限 |
| [scripts/check_doc_refs.mjs](../scripts/check_doc_refs.mjs) | Check repository paths and command entry points without executing document content. |
| [scripts/check_docs.mjs](../scripts/check_docs.mjs) | 校验文档白名单与过程文件 |
| [scripts/check_duplicates.py](../scripts/check_duplicates.py) | Greedy disjoint pairs, ordered by token count then stable path and offset. · pairs |
| [scripts/check_generated_docs.mjs](../scripts/check_generated_docs.mjs) | 从受跟踪源码静态生成组件与文件索引，默认只校验。 |
| [scripts/check_native.mjs](../scripts/check_native.mjs) | 检查原生控件与放行次数 |
| [scripts/check_preflight.mjs](../scripts/check_preflight.mjs) | 从仓库根目录检查环境和本次受保护文件的变动。只读，不安装依赖或修复引用。 |
| [scripts/check_protected.mjs](../scripts/check_protected.mjs) | changes |
| [scripts/check_python.py](../scripts/check_python.py) | Run the smoke or full suite, comparing unittest IDs without parsing tracebacks. · Result、main |
| [scripts/check_secrets.py](../scripts/check_secrets.py) | Scan source files locally. Diagnostics must never include matched text. · literal、main、suspicious |
| [scripts/check_source.py](../scripts/check_source.py) | Read tracked sources, or the trusted tree for the first set of ceilings. No cache or checkout. · changed_lines、counts、git、main、measure、parsed、python_data、sources、verify |
| [scripts/check_source_tokens.mjs](../scripts/check_source_tokens.mjs) | Parse batches from stdin. Never execute code from either tree. |
| [scripts/check_spacing.py](../scripts/check_spacing.py) | Spacing values in business styles, inline declarations and arbitrary utilities. · hits |
| [scripts/complete_research_outline.py](../scripts/complete_research_outline.py) | Explicit, additive completion of one editable industry research directory. · complete、fingerprint、plan、snapshot |
| [scripts/docmost_source.py](../scripts/docmost_source.py) | Verify or acquire pinned, unmodified Docmost source outside this workspace. · digest、main、verify |
| [scripts/elastic_bundle_kit.py](../scripts/elastic_bundle_kit.py) | Official Elastic Bundle Kit for 1:1 smart-box-v4 PPTX -> .pc-elastic.zip workflow. · cmd_extract_assets、cmd_pack、cmd_scan、cmd_verify、main、run_verify |
| [scripts/elastic_bundle_render.mjs](../scripts/elastic_bundle_render.mjs) | Official Headless Chrome renderer for Elastic Bundle Kit: |
| [scripts/install-hooks.mjs](../scripts/install-hooks.mjs) | 为当前工作树启用提交钩子 |
| [scripts/launch.py](../scripts/launch.py) | Open the running V2 application, or build and start it before opening it. · launch、open_browser、running_v2 |
| [scripts/migrate_planning.py](../scripts/migrate_planning.py) | Explicit one-time legacy import. Never starts or writes to the old platform. · accounts、backup、content_of、main、prepare、project_projection、publish、read_db |
| [scripts/package_source.py](../scripts/package_source.py) | Package only this independent V2 project; never include the parent workspace. · allowed、main、sha |
| [scripts/prepare_dossier_example.py](../scripts/prepare_dossier_example.py) | Prepare a standalone, vetted example for offline installation in a data directory. · prepare |
| [scripts/research_backup.py](../scripts/research_backup.py) | Consistent research SQLite backup/restore, including immutable attachments. · copy_database、prepare_dossier_copy、verify |
| [scripts/research_compliance.py](../scripts/research_compliance.py) | Verify Docmost provenance and collect exact installed third-party license notices. · check_provenance、collect_notices、sha |
| [scripts/research_font_metadata.cjs](../scripts/research_font_metadata.cjs) | 读取调研字体元数据 |
| [scripts/run.py](../scripts/run.py) | Start the independent V2 server without original portal or experience services. · main |

## scripts/uat/

| 文件 | 主要导出或职责 |
| --- | --- |
| [scripts/uat/dossier-full-soundcard-uat.cjs](../scripts/uat/dossier-full-soundcard-uat.cjs) | 从空项目实录。仅用页面控件写入，下载的两个包只读核对。 |
| [scripts/uat/dossier-slow-review-uat.cjs](../scripts/uat/dossier-slow-review-uat.cjs) | 慢速审片：在保留实例的隔离副本演示编辑，再只读巡览全量报告。 |
| [scripts/uat/dossier-soundcard-uat.cjs](../scripts/uat/dossier-soundcard-uat.cjs) | 声卡调研从空白创建至导出的隔离走查 |
| [scripts/uat/recorder.cjs](../scripts/uat/recorder.cjs) | 通用浏览器走查录制、耗时打点与离线复盘 |

## services/ai-gateway/

| 文件 | 主要导出或职责 |
| --- | --- |
| [services/ai-gateway/push-agent.mjs](../services/ai-gateway/push-agent.mjs) | 任务协作推送端 push-agent.mjs（零依赖，单文件，拷到成员电脑即可用）。 |
| [services/ai-gateway/runner-agent.mjs](../services/ai-gateway/runner-agent.mjs) | AI 执行器（多机部署的数据面）—— 跑在每个成员自己的电脑上。 |

## services/ai-gateway/public/

| 文件 | 主要导出或职责 |
| --- | --- |
| [services/ai-gateway/public/app.js](../services/ai-gateway/public/app.js) | 工作台 · front end |
| [services/ai-gateway/public/collab-page.js](../services/ai-gateway/public/collab-page.js) | clearBadge、markBadge、renderCollabPage |
| [services/ai-gateway/public/collab.js](../services/ai-gateway/public/collab.js) | ROLES、agentClass、cApi、esc、initViewer、isImage、me、onPush、relTime、renderCollabPanel |
| [services/ai-gateway/public/dialog.js](../services/ai-gateway/public/dialog.js) | closeDialog、confirmDialog、formDialog、infoDialog、openDialog、promptDialog |
| [services/ai-gateway/public/layout.css](../services/ai-gateway/public/layout.css) | layout 样式 |
| [services/ai-gateway/public/people.js](../services/ai-gateway/public/people.js) | renderPeopleSection |
| [services/ai-gateway/public/scaffold.html](../services/ai-gateway/public/scaffold.html) | AI 员工工作台 |

## services/ai-gateway/src/

| 文件 | 主要导出或职责 |
| --- | --- |
| [services/ai-gateway/src/agent-router.mjs](../services/ai-gateway/src/agent-router.mjs) | createAgentRunnerRouter |
| [services/ai-gateway/src/app-server-client.mjs](../services/ai-gateway/src/app-server-client.mjs) | AppServerClient |
| [services/ai-gateway/src/app-server-runner.mjs](../services/ai-gateway/src/app-server-runner.mjs) | AppServerRunner |
| [services/ai-gateway/src/claude-runner.mjs](../services/ai-gateway/src/claude-runner.mjs) | applyClaudeCommand、buildClaudeArgs、findClaudeBinary、getClaudeVersion、normalizeClaudeUsage、runClaudeTask |
| [services/ai-gateway/src/codex-runner.mjs](../services/ai-gateway/src/codex-runner.mjs) | applyCodexCommand、applyProxyPolicy、applySilencePolicy、buildArgs、buildCodexEnv、getCodexCommand、getCodexVersion、runCodexTask |
| [services/ai-gateway/src/config.mjs](../services/ai-gateway/src/config.mjs) | findCodexBinary、loadConfig、normalizeReasoningEffort、resolveAllowedDirectory、saveServerBind、validateTaskInput |
| [services/ai-gateway/src/openai-compatible-runner.mjs](../services/ai-gateway/src/openai-compatible-runner.mjs) | DEFAULT_SYSTEM_PROMPT、createOpenAICompatibleRunner |
| [services/ai-gateway/src/server.mjs](../services/ai-gateway/src/server.mjs) | 调度服务与工作台请求入口 |
| [services/ai-gateway/src/store.mjs](../services/ai-gateway/src/store.mjs) | TaskStore、toRecord |
| [services/ai-gateway/src/task-manager.mjs](../services/ai-gateway/src/task-manager.mjs) | TaskManager |

## services/ai-gateway/src/workbench/

| 文件 | 主要导出或职责 |
| --- | --- |
| [services/ai-gateway/src/workbench/agent-config.mjs](../services/ai-gateway/src/workbench/agent-config.mjs) | createAgent、createLocalAgent、deleteAgent、describeAgent、maskApiKey、probeLocalCli、updateAgentConfig |
| [services/ai-gateway/src/workbench/agent-probe.mjs](../services/ai-gateway/src/workbench/agent-probe.mjs) | listModelsFromEndpoint、probeAgent、probeChatEndpoint |
| [services/ai-gateway/src/workbench/agent-tools.mjs](../services/ai-gateway/src/workbench/agent-tools.mjs) | DEFAULT_MAX_CALLS、MAX_ROUNDS、TOOL_MODES、TOOL_RULES、confineToRoot、createToolSandbox、dangerousCommand、toolSchemasFor |
| [services/ai-gateway/src/workbench/agents.mjs](../services/ai-gateway/src/workbench/agents.mjs) | AGENTS、BUILTIN_AGENT_IDS、CAPABILITIES、agentName、assertAgentUsable、listAgents、recommendAgent |
| [services/ai-gateway/src/workbench/api.mjs](../services/ai-gateway/src/workbench/api.mjs) | AGENTS、DOMAINS、TEMPLATES、handleWorkbenchApi |
| [services/ai-gateway/src/workbench/artifact-writer.mjs](../services/ai-gateway/src/workbench/artifact-writer.mjs) | classifyArtifact、confinePath、describeArtifact、parseFileBlocks、readArtifact、writeRunManifest、writeStepArtifacts |
| [services/ai-gateway/src/workbench/artifacts.mjs](../services/ai-gateway/src/workbench/artifacts.mjs) | collectArtifacts |
| [services/ai-gateway/src/workbench/avatars.mjs](../services/ai-gateway/src/workbench/avatars.mjs) | AVATAR_PRESETS、isAvatarKey、normalizeAvatar、resolveAvatar |
| [services/ai-gateway/src/workbench/flow-events.mjs](../services/ai-gateway/src/workbench/flow-events.mjs) | FLOW_EVENT_TYPES、FlowEventBus、stepPayload |
| [services/ai-gateway/src/workbench/flow-runner.mjs](../services/ai-gateway/src/workbench/flow-runner.mjs) | FlowRunner、readCheckIssues、readCheckVerdict、readConditionOption、readConditionVerdict、taskProgressText |
| [services/ai-gateway/src/workbench/flows.mjs](../services/ai-gateway/src/workbench/flows.mjs) | DEFAULT_CHECK_CRITERIA、DEFAULT_CONDITION_OPTIONS、FlowStore、chainEdges、checkReferences、collectReferences、normalizeFlowPayload、resolvePrompt |
| [services/ai-gateway/src/workbench/hub-client.mjs](../services/ai-gateway/src/workbench/hub-client.mjs) | HubClient、HubError、parseDetailPage、parseListPage |
| [services/ai-gateway/src/workbench/hub-settings.mjs](../services/ai-gateway/src/workbench/hub-settings.mjs) | describeHubSettings、loadHubSettings、saveHubSettings |
| [services/ai-gateway/src/workbench/model-presets.mjs](../services/ai-gateway/src/workbench/model-presets.mjs) | LOCAL_CLI_PRESETS、MODEL_PRESETS、PRESET_VIEWS、findPreset |
| [services/ai-gateway/src/workbench/parse.mjs](../services/ai-gateway/src/workbench/parse.mjs) | parseResult、summarize |
| [services/ai-gateway/src/workbench/pricing-fetcher.mjs](../services/ai-gateway/src/workbench/pricing-fetcher.mjs) | buildPricingPrompt、parsePricingReply |
| [services/ai-gateway/src/workbench/pricing.mjs](../services/ai-gateway/src/workbench/pricing.mjs) | MAX_PRICING_RATE、costOf、hasPricing、mergeUsage、normalizePricing、normalizeUsage |
| [services/ai-gateway/src/workbench/research.mjs](../services/ai-gateway/src/workbench/research.mjs) | ResearchFailure、bindResearchService、isLegacyResearch、rejectResearchRequest、requireWritable、researchOwner、researchResult、researchView、retired、trustedResearch |
| [services/ai-gateway/src/workbench/run-workspace.mjs](../services/ai-gateway/src/workbench/run-workspace.mjs) | WORKSPACE_MODES、WORKSPACE_ROOT、applyChanges、diffPath、isManagedWorkspace、prepareWorkspace、removeWorkspace、summarizeChanges、workspaceMode、workspacePathFor、workspaceRelative |
| [services/ai-gateway/src/workbench/skill-mount.mjs](../services/ai-gateway/src/workbench/skill-mount.mjs) | applySkills、autoSkillNames、skillStoreFor |
| [services/ai-gateway/src/workbench/skill-store.mjs](../services/ai-gateway/src/workbench/skill-store.mjs) | SkillStore、SkillStoreError、parseFrontmatter |
| [services/ai-gateway/src/workbench/stats.mjs](../services/ai-gateway/src/workbench/stats.mjs) | computeArtifactStats、computeFlowStats、computeStats、inDashboard、localDate |
| [services/ai-gateway/src/workbench/templates.mjs](../services/ai-gateway/src/workbench/templates.mjs) | DOMAINS、OUTPUT_CONTRACT、TEMPLATES、buildPrompt、domainName、findTemplate |
| [services/ai-gateway/src/workbench/updater.mjs](../services/ai-gateway/src/workbench/updater.mjs) | UpdateError、Updater、compareVersions、defaultManifestUrl、normalizeManifest、updateInternals |

## services/ai-gateway/src/workbench/accounts/

| 文件 | 主要导出或职责 |
| --- | --- |
| [services/ai-gateway/src/workbench/accounts/api.mjs](../services/ai-gateway/src/workbench/accounts/api.mjs) | createAccountsApi、serverAddressForCode |
| [services/ai-gateway/src/workbench/accounts/service.mjs](../services/ai-gateway/src/workbench/accounts/service.mjs) | AccountsService、ROLES、SESSION_COOKIE、isRole、roleLabel |

## services/ai-gateway/src/workbench/collab/

| 文件 | 主要导出或职责 |
| --- | --- |
| [services/ai-gateway/src/workbench/collab/api.mjs](../services/ai-gateway/src/workbench/collab/api.mjs) | createCollabApi |
| [services/ai-gateway/src/workbench/collab/service.mjs](../services/ai-gateway/src/workbench/collab/service.mjs) | CollabService、KINDS、KIND_NAME、MEMBER_ROLES、isRole、roleLabel |

## services/ai-gateway/src/workbench/runner/

| 文件 | 主要导出或职责 |
| --- | --- |
| [services/ai-gateway/src/workbench/runner/api.mjs](../services/ai-gateway/src/workbench/runner/api.mjs) | createRunnerApi |

## services/ai-gateway/src/workbench/user-agents/

| 文件 | 主要导出或职责 |
| --- | --- |
| [services/ai-gateway/src/workbench/user-agents/service.mjs](../services/ai-gateway/src/workbench/user-agents/service.mjs) | BUILTIN_KINDS、UserAgentsService |

## web/src/

| 文件 | 主要导出或职责 |
| --- | --- |
| [web/src/App.tsx](../web/src/App.tsx) | default App |
| [web/src/main.tsx](../web/src/main.tsx) | 挂载前端应用 |
| [web/src/scheduler-frame.ts](../web/src/scheduler-frame.ts) | 内部入口 · connect、showError |

## web/src/ · 样式

| 文件 | 主要导出或职责 |
| --- | --- |
| [web/src/components/approval-center.css](../web/src/components/approval-center.css) | approval-center 样式 |
| [web/src/components/data-control/data-control.css](../web/src/components/data-control/data-control.css) | data-control 样式 |
| [web/src/components/dossier/dossier.module.css](../web/src/components/dossier/dossier.module.css) | dossier.module 样式 |
| [web/src/components/knowledge-page.css](../web/src/components/knowledge-page.css) | knowledge-page 样式 |
| [web/src/components/personnel-page.css](../web/src/components/personnel-page.css) | personnel-page 样式 |
| [web/src/components/planning-center-handoff.css](../web/src/components/planning-center-handoff.css) | planning-center-handoff 样式 |
| [web/src/components/planning-center.css](../web/src/components/planning-center.css) | planning-center 样式 |
| [web/src/components/planning-pages.css](../web/src/components/planning-pages.css) | planning-pages 样式 |
| [web/src/components/research-history-workspace.css](../web/src/components/research-history-workspace.css) | research-history-workspace 样式 |
| [web/src/components/research-page.css](../web/src/components/research-page.css) | research-page 样式 |
| [web/src/components/reviews-page.css](../web/src/components/reviews-page.css) | reviews-page 样式 |
| [web/src/components/scorecards/matrix.module.css](../web/src/components/scorecards/matrix.module.css) | matrix.module 样式 |
| [web/src/components/task-progress-page.css](../web/src/components/task-progress-page.css) | task-progress-page 样式 |
| [web/src/components/templates-page.css](../web/src/components/templates-page.css) | templates-page 样式 |
| [web/src/components/work-overview.css](../web/src/components/work-overview.css) | work-overview 样式 |
| [web/src/index.css](../web/src/index.css) | index 样式 |
| [web/src/scheduler.css](../web/src/scheduler.css) | scheduler 样式 |

## web/src/components/

| 文件 | 主要导出或职责 |
| --- | --- |
| [web/src/components/JellyRadio.tsx](../web/src/components/JellyRadio.tsx) | JellyRadioItem、JellyRadioProps、default JellyRadio |
| [web/src/components/ai-page.tsx](../web/src/components/ai-page.tsx) | AiPage、aiPages |
| [web/src/components/app-sidebar.tsx](../web/src/components/app-sidebar.tsx) | AppSidebar |
| [web/src/components/approval-center.tsx](../web/src/components/approval-center.tsx) | ApprovalCenter |
| [web/src/components/capability-pages.tsx](../web/src/components/capability-pages.tsx) | InteractionPage、TablePage、TypePage |
| [web/src/components/competitiveness-ledger-page.tsx](../web/src/components/competitiveness-ledger-page.tsx) | CompetitivenessLedgerPage |
| [web/src/components/dashboard-page.tsx](../web/src/components/dashboard-page.tsx) | DashboardPage |
| [web/src/components/dingtalk-login.tsx](../web/src/components/dingtalk-login.tsx) | DingTalkLogin |
| [web/src/components/exhibitions-page.tsx](../web/src/components/exhibitions-page.tsx) | ExhibitionsPage |
| [web/src/components/hub-page.tsx](../web/src/components/hub-page.tsx) | HubPage、HubView |
| [web/src/components/hub-publish-review.tsx](../web/src/components/hub-publish-review.tsx) | HubPublishReview |
| [web/src/components/knowledge-ai-panel.tsx](../web/src/components/knowledge-ai-panel.tsx) | KnowledgeAiContext、KnowledgeAiDialog、KnowledgeAiPanel |
| [web/src/components/knowledge-page.tsx](../web/src/components/knowledge-page.tsx) | KnowledgePage |
| [web/src/components/login-page.tsx](../web/src/components/login-page.tsx) | LoginPage |
| [web/src/components/management-center-page.tsx](../web/src/components/management-center-page.tsx) | ManagementCenterPage、ManagementDataset |
| [web/src/components/management-report-editor.tsx](../web/src/components/management-report-editor.tsx) | ManagementReportEditor |
| [web/src/components/overview.tsx](../web/src/components/overview.tsx) | Overview、OverviewProps |
| [web/src/components/personnel-actions.tsx](../web/src/components/personnel-actions.tsx) | PersonnelActions、PersonnelActionsProps |
| [web/src/components/personnel-avatar.tsx](../web/src/components/personnel-avatar.tsx) | PersonnelAvatar、PersonnelAvatarProps |
| [web/src/components/personnel-department-tree.tsx](../web/src/components/personnel-department-tree.tsx) | PersonnelDepartmentTree、PersonnelDepartmentTreeProps |
| [web/src/components/personnel-events.tsx](../web/src/components/personnel-events.tsx) | PersonnelEvents、PersonnelEventsProps |
| [web/src/components/personnel-forms.tsx](../web/src/components/personnel-forms.tsx) | PersonnelForms、PersonnelFormsProps |
| [web/src/components/personnel-operation.tsx](../web/src/components/personnel-operation.tsx) | PersonnelOperation、PersonnelOperationProps |
| [web/src/components/personnel-page.tsx](../web/src/components/personnel-page.tsx) | PersonnelPage、PersonnelPageProps |
| [web/src/components/personnel-profile.tsx](../web/src/components/personnel-profile.tsx) | PersonnelProfile、PersonnelProfileProps |
| [web/src/components/personnel-status.tsx](../web/src/components/personnel-status.tsx) | PersonnelStatus、PersonnelStatusProps |
| [web/src/components/personnel-sync-feedback.tsx](../web/src/components/personnel-sync-feedback.tsx) | PersonnelSyncFeedback、PersonnelSyncFeedbackProps |
| [web/src/components/planning-center-add-page-modal.tsx](../web/src/components/planning-center-add-page-modal.tsx) | AddPagePayload、PlanningCenterAddPageModal |
| [web/src/components/planning-center-chrome.tsx](../web/src/components/planning-center-chrome.tsx) | PlanningCenterChrome |
| [web/src/components/planning-center-global-style-popover.tsx](../web/src/components/planning-center-global-style-popover.tsx) | PlanningCenterGlobalStylePopover、PlanningCenterGlobalStylePopoverProps |
| [web/src/components/planning-center-gpt-modal.tsx](../web/src/components/planning-center-gpt-modal.tsx) | ExternalContentFocus、GptModalMode、PlanningCenterGptModal、PlanningCenterGptModalProps |
| [web/src/components/planning-center-handoff.tsx](../web/src/components/planning-center-handoff.tsx) | PlanningCenterHandoff |
| [web/src/components/planning-center-history-drawer.tsx](../web/src/components/planning-center-history-drawer.tsx) | PlanningCenterHistoryDrawer、PlanningCenterHistoryDrawerProps |
| [web/src/components/planning-center-layout-picker.tsx](../web/src/components/planning-center-layout-picker.tsx) | PlanningCenterLayoutPicker、PlanningCenterLayoutPickerProps |
| [web/src/components/planning-center-layouts.tsx](../web/src/components/planning-center-layouts.tsx) | PlanningCenterLayouts |
| [web/src/components/planning-center-library.tsx](../web/src/components/planning-center-library.tsx) | PlanningCenterLibrary |
| [web/src/components/planning-center-packs.tsx](../web/src/components/planning-center-packs.tsx) | PlanningCenterPacks |
| [web/src/components/planning-center-page.tsx](../web/src/components/planning-center-page.tsx) | PlanningCenterPage |
| [web/src/components/planning-center-runs-editor.tsx](../web/src/components/planning-center-runs-editor.tsx) | PlanningCenterRunsEditor |
| [web/src/components/planning-center-section-tree-picker.tsx](../web/src/components/planning-center-section-tree-picker.tsx) | PlanningCenterSectionTreePicker |
| [web/src/components/planning-center-side-panel.tsx](../web/src/components/planning-center-side-panel.tsx) | PlanningCenterSidePanel、PlanningCenterSidePanelProps、PlanningSideTab |
| [web/src/components/planning-center-slide-dock.tsx](../web/src/components/planning-center-slide-dock.tsx) | CanvasViewZoom、PlanningCenterSlideDock、PlanningCenterSlideDockProps |
| [web/src/components/planning-center-smart-editor.tsx](../web/src/components/planning-center-smart-editor.tsx) | PlanningCenterSmartEditor |
| [web/src/components/planning-center-table-modal.tsx](../web/src/components/planning-center-table-modal.tsx) | PlanningCenterTableModal、PlanningCenterTableModalProps |
| [web/src/components/planning-center-workspace.tsx](../web/src/components/planning-center-workspace.tsx) | PlanningCenterWorkspace |
| **【企划冻结】** [web/src/components/planning-center-wps-table.tsx](../web/src/components/planning-center-wps-table.tsx) | PlanningCenterWpsTable |
| [web/src/components/planning-directory-template-detail.tsx](../web/src/components/planning-directory-template-detail.tsx) | PlanningDirectoryTemplateDetail |
| [web/src/components/planning-directory-templates-list.tsx](../web/src/components/planning-directory-templates-list.tsx) | PlanningDirectoryTemplatesList |
| [web/src/components/planning-output.tsx](../web/src/components/planning-output.tsx) | PlanningOutput |
| [web/src/components/planning-slide-viewer.tsx](../web/src/components/planning-slide-viewer.tsx) | PlanningSlideViewer |
| [web/src/components/platform-open-source.tsx](../web/src/components/platform-open-source.tsx) | PlatformOpenSource |
| [web/src/components/project-report.tsx](../web/src/components/project-report.tsx) | ContentView、ProjectReport |
| [web/src/components/research-detail-header.tsx](../web/src/components/research-detail-header.tsx) | ResearchDetailHeader |
| [web/src/components/research-draft-history.tsx](../web/src/components/research-draft-history.tsx) | DraftChapter、ResearchDraftHistory |
| [web/src/components/research-history-detail.tsx](../web/src/components/research-history-detail.tsx) | ResearchHistoryDetail |
| [web/src/components/research-history-workspace.tsx](../web/src/components/research-history-workspace.tsx) | HistoryEntryTab、HistoryNodeSummary、ResearchHistoryWorkspace |
| [web/src/components/research-material.tsx](../web/src/components/research-material.tsx) | ResearchMaterial |
| [web/src/components/research-node-surface.tsx](../web/src/components/research-node-surface.tsx) | NodeHandle、NodeSurface |
| [web/src/components/research-output.tsx](../web/src/components/research-output.tsx) | ResearchOutput |
| [web/src/components/research-page.tsx](../web/src/components/research-page.tsx) | ResearchPage |
| [web/src/components/research-project-library.tsx](../web/src/components/research-project-library.tsx) | ResearchProjectLibrary、ResearchProjectSummary |
| [web/src/components/research-task-progress.tsx](../web/src/components/research-task-progress.tsx) | ResearchTaskProgress |
| [web/src/components/research-template-detail.tsx](../web/src/components/research-template-detail.tsx) | ResearchTemplateDetail |
| [web/src/components/research-templates-list.tsx](../web/src/components/research-templates-list.tsx) | ResearchTemplatesList |
| [web/src/components/reviews-page.tsx](../web/src/components/reviews-page.tsx) | ReviewsPage |
| [web/src/components/search-command.tsx](../web/src/components/search-command.tsx) | SearchCommand |
| [web/src/components/stage-plan.tsx](../web/src/components/stage-plan.tsx) | StagePlan |
| [web/src/components/status-page.tsx](../web/src/components/status-page.tsx) | StatusPage |
| [web/src/components/task-artifacts.tsx](../web/src/components/task-artifacts.tsx) | ArtifactContent、TaskOutputs |
| [web/src/components/task-history.tsx](../web/src/components/task-history.tsx) | TaskHistory |
| [web/src/components/task-progress-page.tsx](../web/src/components/task-progress-page.tsx) | TaskProgressPage |
| [web/src/components/task-requests.tsx](../web/src/components/task-requests.tsx) | TaskApprovalWorkspace |
| [web/src/components/task-review-artifact.tsx](../web/src/components/task-review-artifact.tsx) | TaskReviewArtifact |
| [web/src/components/templates-page.tsx](../web/src/components/templates-page.tsx) | LeaveGuard、TemplatesPage |
| [web/src/components/theme-toggle.tsx](../web/src/components/theme-toggle.tsx) | ThemeToggle |
| [web/src/components/user-menu.tsx](../web/src/components/user-menu.tsx) | UserMenu、UserMenuProps |
| [web/src/components/workflow-actions.tsx](../web/src/components/workflow-actions.tsx) | WorkflowActions |
| [web/src/components/workflow-plan.tsx](../web/src/components/workflow-plan.tsx) | WorkflowPlan |

## web/src/components/data-control/

| 文件 | 主要导出或职责 |
| --- | --- |
| [web/src/components/data-control/admin-operation-dialogs.tsx](../web/src/components/data-control/admin-operation-dialogs.tsx) | AdminOperationDialog、AdminOperationDialogProps、CapabilityGapDialog、CapabilityGapDialogProps、CreateTaskDialog、CreateTaskDialogProps |
| [web/src/components/data-control/data-control-page.tsx](../web/src/components/data-control/data-control-page.tsx) | DataControlPage、DataControlPageProps |
| [web/src/components/data-control/data-control-status.tsx](../web/src/components/data-control/data-control-status.tsx) | ACCOUNT_STATUS_LABELS、AccountStatusDot、AccountStatusDotProps、BusinessKindTag、BusinessKindTagProps、ContentOverviewCard、ContentOverviewCardProps、DateTimeText、DateTimeTextProps、EXECUTION_STATUS_LABELS、ExecutionStatusDot、ExecutionStatusDotProps、OUTPUT_FORMAT_LABELS、OUTPUT_VALIDITY_LABELS、OutputValidityDot、OutputValidityDotProps、REVIEW_DISPOSITION_LABELS、REVIEW_STATUS_LABELS、ReviewLevelDot、ReviewLevelDotProps、ReviewStatusDot、ReviewStatusDotProps、STAGE_LABELS、TaskStageDot、TaskStageDotProps |
| [web/src/components/data-control/events-and-executions.tsx](../web/src/components/data-control/events-and-executions.tsx) | DataControlEventsList、DataControlEventsListProps、DataControlExecutionsList、DataControlExecutionsListProps |
| [web/src/components/data-control/execution-detail-drawer.tsx](../web/src/components/data-control/execution-detail-drawer.tsx) | ExecutionDetailDrawer、ExecutionDetailDrawerProps |
| [web/src/components/data-control/output-detail-drawer.tsx](../web/src/components/data-control/output-detail-drawer.tsx) | OutputDetailDrawer、OutputDetailDrawerProps |
| [web/src/components/data-control/output-list.tsx](../web/src/components/data-control/output-list.tsx) | DataControlOutputList、DataControlOutputListProps |
| [web/src/components/data-control/people-workload-list.tsx](../web/src/components/data-control/people-workload-list.tsx) | PeopleWorkloadList、PeopleWorkloadListProps |
| [web/src/components/data-control/review-correction-modal.tsx](../web/src/components/data-control/review-correction-modal.tsx) | ReviewCorrectionModal、ReviewCorrectionModalProps |
| [web/src/components/data-control/review-list.tsx](../web/src/components/data-control/review-list.tsx) | DataControlReviewList、DataControlReviewListProps |
| [web/src/components/data-control/task-detail-drawer.tsx](../web/src/components/data-control/task-detail-drawer.tsx) | TaskDetailDrawer、TaskDetailDrawerProps |
| [web/src/components/data-control/task-list.tsx](../web/src/components/data-control/task-list.tsx) | DataControlTaskList、DataControlTaskListProps |
| [web/src/components/data-control/trash-list.tsx](../web/src/components/data-control/trash-list.tsx) | DataControlTrashList、DataControlTrashListProps |

## web/src/components/dossier/

| 文件 | 主要导出或职责 |
| --- | --- |
| [web/src/components/dossier/dossier-details.tsx](../web/src/components/dossier/dossier-details.tsx) | DossierDetails |
| [web/src/components/dossier/dossier-editor.tsx](../web/src/components/dossier/dossier-editor.tsx) | Editor |
| [web/src/components/dossier/dossier-library.tsx](../web/src/components/dossier/dossier-library.tsx) | DossierLibrary |
| [web/src/components/dossier/dossier-lightbox.tsx](../web/src/components/dossier/dossier-lightbox.tsx) | Album、Lightbox、Photo |
| [web/src/components/dossier/dossier-matrix.tsx](../web/src/components/dossier/dossier-matrix.tsx) | Matrix |
| [web/src/components/dossier/dossier-page.tsx](../web/src/components/dossier/dossier-page.tsx) | DossierPreview、Workspace、default DossierPage |
| [web/src/components/dossier/dossier-reader.tsx](../web/src/components/dossier/dossier-reader.tsx) | FlagFilter、Reader |
| [web/src/components/dossier/dossier-task-dialog.tsx](../web/src/components/dossier/dossier-task-dialog.tsx) | DossierTaskDialog |
| [web/src/components/dossier/dossier-templates.tsx](../web/src/components/dossier/dossier-templates.tsx) | TemplateCreate、default DossierTemplates |
| [web/src/components/dossier/dossier-tools.tsx](../web/src/components/dossier/dossier-tools.tsx) | DossierOutput、DossierTools |
| [web/src/components/dossier/dossier-tree.tsx](../web/src/components/dossier/dossier-tree.tsx) | ReportSearch、Tree |
| [web/src/components/dossier/outline.ts](../web/src/components/dossier/outline.ts) | Hit、flaggedRows、locate、outline、searchReport |
| [web/src/components/dossier/use-action.ts](../web/src/components/dossier/use-action.ts) | useAction |

## web/src/components/scorecards/

| 文件 | 主要导出或职责 |
| --- | --- |
| [web/src/components/scorecards/analysis.tsx](../web/src/components/scorecards/analysis.tsx) | Analysis |
| [web/src/components/scorecards/arrange.tsx](../web/src/components/scorecards/arrange.tsx) | useArrange |
| [web/src/components/scorecards/editor.tsx](../web/src/components/scorecards/editor.tsx) | Editor、Target |
| [web/src/components/scorecards/form.tsx](../web/src/components/scorecards/form.tsx) | FilePicker、Form |
| [web/src/components/scorecards/library.tsx](../web/src/components/scorecards/library.tsx) | Library |
| [web/src/components/scorecards/matrix-window.ts](../web/src/components/scorecards/matrix-window.ts) | useMatrixRows、useMatrixWindow |
| [web/src/components/scorecards/matrix.tsx](../web/src/components/scorecards/matrix.tsx) | Matrix |
| [web/src/components/scorecards/profile.tsx](../web/src/components/scorecards/profile.tsx) | Levels、Materials |
| [web/src/components/scorecards/report.tsx](../web/src/components/scorecards/report.tsx) | Report |
| [web/src/components/scorecards/resize.tsx](../web/src/components/scorecards/resize.tsx) | Resize |
| [web/src/components/scorecards/scorecard-page.tsx](../web/src/components/scorecards/scorecard-page.tsx) | default ScorecardPage |
| [web/src/components/scorecards/transfer.tsx](../web/src/components/scorecards/transfer.tsx) | ExportForm、ImportForm |
| [web/src/components/scorecards/workspace.tsx](../web/src/components/scorecards/workspace.tsx) | Workspace |

## web/src/components/ui/

| 文件 | 主要导出或职责 |
| --- | --- |
| [web/src/components/ui/button.tsx](../web/src/components/ui/button.tsx) | Button、buttonVariants |
| [web/src/components/ui/separator.tsx](../web/src/components/ui/separator.tsx) | Separator |
| [web/src/components/ui/sidebar.tsx](../web/src/components/ui/sidebar.tsx) | Sidebar、SidebarContent、SidebarFooter、SidebarGroup、SidebarGroupAction、SidebarGroupContent、SidebarGroupLabel、SidebarHeader、SidebarInput、SidebarInset、SidebarMenu、SidebarMenuAction、SidebarMenuBadge、SidebarMenuButton、SidebarMenuItem、SidebarMenuSkeleton、SidebarMenuSub、SidebarMenuSubButton、SidebarMenuSubItem、SidebarProvider、SidebarRail、SidebarSeparator、SidebarTrigger、useSidebar |
| [web/src/components/ui/tooltip.tsx](../web/src/components/ui/tooltip.tsx) | Tooltip、TooltipContent、TooltipProvider、TooltipTrigger |

## web/src/data/

| 文件 | 主要导出或职责 |
| --- | --- |
| [web/src/data/dingtalk-login.ts](../web/src/data/dingtalk-login.ts) | dingTalkLoginText |
| [web/src/data/personnel.ts](../web/src/data/personnel.ts) | MODULES、PersonForm、PersonnelView、StatusChange、TAGS、accessFor、accessLabels、actionAdvice、actionConfirm、actionNames、availableActions、businessState、canManageExhibitions、describe、inPersonnelView、loginMethod、missingExplanation、missingIdentity、personnelText、personnelTime、personnelViews、protectedAction、roleName、statusText、syncSteps |

## web/src/hooks/

| 文件 | 主要导出或职责 |
| --- | --- |
| [web/src/hooks/use-data-control.ts](../web/src/hooks/use-data-control.ts) | DataControlController、UseDataControlOptions、buildDataControlHash、getTaskTab、getTopMode、parseDataControlHash、useDataControl |
| [web/src/hooks/use-dingtalk-login.ts](../web/src/hooks/use-dingtalk-login.ts) | useDingTalkLogin |
| [web/src/hooks/use-personnel-operation.ts](../web/src/hooks/use-personnel-operation.ts) | PersonnelOperationController、usePersonnelOperation |
| [web/src/hooks/use-personnel-sync.ts](../web/src/hooks/use-personnel-sync.ts) | usePersonnelSync |
| [web/src/hooks/use-personnel.ts](../web/src/hooks/use-personnel.ts) | PersonnelController、PersonnelEdit、personnelWrite、usePersonnel |
| [web/src/hooks/use-scorecard.ts](../web/src/hooks/use-scorecard.ts) | SessionProps、denied、isConflict、message、useScorecard |

## web/src/lib/

| 文件 | 主要导出或职责 |
| --- | --- |
| [web/src/lib/data-control-api.ts](../web/src/lib/data-control-api.ts) | DATA_CONTROL_CAPABILITY_GAPS、DataControlDemoStore、DemoCommitResult、REAL_UNSUPPORTED_MESSAGE、buildDemoSnapshot、commitDemoBatchOrTaskOperation、commitDemoHistoryRevision、commitDemoOutputReplace、commitDemoReviewCorrection、commitDemoTaskCreate、createDemoStore、loadRealSnapshot、nowShanghaiString、plusHoursShanghaiString、retryDemoExecutionFailed、runPreflight |
| [web/src/lib/data-control-client.ts](../web/src/lib/data-control-client.ts) | syncBusinessDraftCleanup |
| [web/src/lib/data-control-demo-data.ts](../web/src/lib/data-control-demo-data.ts) | DEMO_DEFAULT_SAVED_VIEWS、DEMO_OWNERS、createInitialDemoEvents、createInitialDemoExecutions、createInitialDemoOutputs、createInitialDemoReviews、createInitialDemoTasks、createInitialDemoTrash |
| [web/src/lib/data-control-types.ts](../web/src/lib/data-control-types.ts) | DataControlAccountStatus、DataControlActionType、DataControlAuditEvent、DataControlBusinessKind、DataControlCapabilityGap、DataControlCategory、DataControlContentOverview、DataControlContentOverviewItem、DataControlExecutionItemResult、DataControlExecutionRecord、DataControlExecutionStatus、DataControlMode、DataControlOutputFormat、DataControlOutputPartition、DataControlOutputRecord、DataControlOutputReference、DataControlOutputRevisionEntry、DataControlOutputValidity、DataControlOwnerRef、DataControlPersonWorkload、DataControlPreflightResult、DataControlPreflightTarget、DataControlPurgeCarrierItem、DataControlReviewDisposition、DataControlReviewLevel、DataControlReviewRecord、DataControlReviewRevision、DataControlReviewStatus、DataControlRouteView、DataControlSavedView、DataControlSelectionScope、DataControlSlidePreview、DataControlSnapshot、DataControlTaskRecord、DataControlTaskStage、DataControlTaskTab、DataControlTaskVersionSnapshot、DataControlTopMode、DataControlTrashRecord、DataControlUserPreferences |
| [web/src/lib/data-control-workbench.ts](../web/src/lib/data-control-workbench.ts) | ManagementWorkbench、bindManagementAccount、clearManagementWorkbench、managementRequestPath、managementRoute、managementWorkbench、openManagementWorkbench、openTaskReview、syncManagementOutput |
| [web/src/lib/dossier-api.ts](../web/src/lib/dossier-api.ts) | AssetRoot、Checkpoint、DocumentState、Entry、NamedTask、Source、api、route、useAssetUrl |
| [web/src/lib/dossier-drafts.ts](../web/src/lib/dossier-drafts.ts) | pendingDrafts、prefix、recorder、recoverable |
| [web/src/lib/dossier-schema.ts](../web/src/lib/dossier-schema.ts) | Asset、Block、Chapter、Kind、Meta、Of、Point、Project、assetSchema、dossier、flatten、meta、pictures、rowLabel |
| [web/src/lib/download.ts](../web/src/lib/download.ts) | downloadBlob、downloadJson、downloadText、safeFileName |
| [web/src/lib/format-time.ts](../web/src/lib/format-time.ts) | currentShanghaiDay、formatClock、formatDate、formatDateTime、formatDateTimeFull、formatHistoryTime、formatListDate、formatListTime、formatMonthDayTime、formatRelativeTime |
| [web/src/lib/management-pdf.ts](../web/src/lib/management-pdf.ts) | ReportPreview、readPdf |
| [web/src/lib/management-report-export.ts](../web/src/lib/management-report-export.ts) | exportReportDocx、exportReportPng |
| [web/src/lib/management-report.ts](../web/src/lib/management-report.ts) | REPORT_PAGE_CSS、REPORT_TEMPLATES、ReportDataset、ReportTemplateInfo、ReportTemplates、reportDefaults、reportPlainText、reportTitle、weekPeriod |
| [web/src/lib/planning-center-divider.ts](../web/src/lib/planning-center-divider.ts) | DerivedDividerMeta、LAYOUT_CATEGORY_OPTIONS、LayoutStructureCategory、classifyLayoutCategory、deriveDividerDefaults、filterAndRankLayouts、getLayoutChapterTags、isCoverSectionRef、isDividerLayout、isDividerSection、isFrameLayout、isFrameSectionRef、resolveEffectiveDividerContent |
| [web/src/lib/planning-center-drafts.ts](../web/src/lib/planning-center-drafts.ts) | SnapshotReuseBundle、SnapshotReuseImage、SnapshotReuseText、captureLayoutSnapshot、extractSnapshotReuseData、hasEditedLayoutContent、switchLayoutContentState |
| [web/src/lib/planning-center-elements.ts](../web/src/lib/planning-center-elements.ts) | CanvasElement、CanvasElementAction、CanvasElementGroup、CanvasElementRemoval、applyCanvasElementAction、collectCanvasElements、groupCanvasElements、resolveCanvasFieldKey |
| [web/src/lib/planning-center-layout-sync.ts](../web/src/lib/planning-center-layout-sync.ts) | FIXED_SPECIAL_FORM_CODES、LayoutCompareAnalysis、LayoutCompareMapping、LayoutFieldMeta、analyzeLayoutSwitchComparison、buildV4FormFromLayout、clearV4FormValues、copySourceFieldIntoTargetField、extractLayoutFieldMeta、fillV4FormWithSamples、hasUserFilledV4Content、hydrateV4FormFromCanvas、inferTextFieldLabel、isBulletRowListFrame、isFieldUntouchedSample、isPolicyBodyFrame、summarizeFieldPreview |
| [web/src/lib/planning-center-v4-content.ts](../web/src/lib/planning-center-v4-content.ts) | GptBatchApplyPageResult、GptBatchPageSpec、MANPOWER_RATE_PER_DAY、PcV4Field、PcV4FieldFormat、PcV4FieldImage、PcV4ManpowerModule、PcV4PageForm、PcV4PointItem、PcV4Rating、V4StandardRow、V4_FIELD_FORMAT_LABELS、V4_RATING_OPTIONS、V4_STANDARDS_12、applyManpowerSyncToCostForm、buildDefaultManpowerModules、buildGptPromptForSelectedPages、buildGptPromptForV4Form、buildInitialV4Form、buildStandardsFullTable、computeManpowerSummary、convertV4FieldFormat、findStandardsTable、formatYuanWan、inspectLayoutCapabilities、isV4FieldFilled、parseAndApplyGptJson、parseBatchGptJson、parseNumericValue、projectV4FormToSlide、resolveStandardsRows、syncCanvasEditsBackToV4Form |
| [web/src/lib/planning-center.ts](../web/src/lib/planning-center.ts) | LAYOUT_TYPE_LABELS、PLANNING_CENTER_API、PcChromeAsset、PcContentModel、PcExportRecord、PcHandoffHeader、PcHandoffItem、PcHandoffReceipt、PcHandoffSummary、PcHandoffView、PcLayoutImageMeta、PcLayoutSlot、PcLayoutSnapshot、PcLayoutTableMeta、PcLinkedPublication、PcMeta、PcProjectDetail、PcProjectSummary、PcSection、PcSectionCatalogItem、PcStagingInspect、PcStagingSlide、PcStashedItem、PcStyleLayout、PcStylePack、PcTableData、PcTheme、SEMANTIC_KEY_OPTIONS、STRUCTURE_KIND_LABELS、formatBytes、pcPost、pcUploadBinary、projectContentModelToSlots、readSemanticValue、withEditableDefaultCover、writeSemanticValue |
| [web/src/lib/planning-directory-templates.ts](../web/src/lib/planning-directory-templates.ts) | ChapterGroup、DirSection、DirSectionTable、DirTemplateCatalog、DirTemplateDetail、DirTemplateEvent、DirTemplateSummary、DirTemplateVersionInfo、PLANNING_DIR_TEMPLATE_API、ParsedPlanningDirImport、countSectionStats、exportPlanningDirTemplateJson、groupSectionsByChapter、isBuiltinSpecialSection、newDirSectionId、parsePlanningDirTemplateImport、planningDirTemplateApi、sectionRoleLabel |
| [web/src/lib/platform-api.ts](../web/src/lib/platform-api.ts) | Department、DirectoryJob、DirectoryMember、PersonnelAction、PersonnelDirectory、PersonnelEvent、PersonnelOperation、PersonnelProfile、PersonnelTarget、PlatformAccount、PlatformApiError、PlatformApiOptions、platformApi |
| [web/src/lib/project-labels.ts](../web/src/lib/project-labels.ts) | fieldLabels |
| [web/src/lib/research-import.ts](../web/src/lib/research-import.ts) | researchImportArchive |
| [web/src/lib/research-navigation.ts](../web/src/lib/research-navigation.ts) | ResearchListState、dossierLink、initialResearchList、readResearchList、rememberResearchReturn、researchDetailLink、researchParams、researchReviewLink、returnResearch、saveResearchList |
| [web/src/lib/research-templates.ts](../web/src/lib/research-templates.ts) | ParsedImport、RESEARCH_TEMPLATE_API、TemplateCatalog、TemplateDetail、TemplateEvent、TemplateNode、TemplateSummary、TemplateVersionInfo、blankDoc、downloadText、exportResearchTemplateJson、exportResearchTemplateMarkdown、newTemplateId、orderedNodes、parseResearchTemplateImport、researchTemplateApi、safeFileName |
| [web/src/lib/research-utils.ts](../web/src/lib/research-utils.ts) | LiveDraftPatch、NodeSaveState、RESEARCH_API、ResearchNode、ResearchProject、dateDividerInfo、downloadBlob、formatRelativeTime、formatShanghaiClock、formatShanghaiDateTime、isTransientNetworkError、researchPost、statusKindOf |
| [web/src/lib/reviews.ts](../web/src/lib/reviews.ts) | Minutes、MinutesEdit、PlanningCenterSnapshot、PlanningCenterSnapshotFile、REVIEW_API、Review、ReviewRow、Workflow、WorkflowInfo、dimensionNames、levelName、reviewPost、stageName、statusName |
| [web/src/lib/scorecard-excel.ts](../web/src/lib/scorecard-excel.ts) | fromBook、toBook |
| [web/src/lib/scorecard-export.ts](../web/src/lib/scorecard-export.ts) | compatible、defaults、offline |
| [web/src/lib/scorecard-images.ts](../web/src/lib/scorecard-images.ts) | checkPhoto、imageBudget、photoBytes、photoError、photoLimit、totalError |
| [web/src/lib/scorecard-import.ts](../web/src/lib/scorecard-import.ts) | ImportData、backupFormat、blank、combine、empty、mergeRows、metric、numberField、parseJson、validatePreview |
| [web/src/lib/scorecard-math.ts](../web/src/lib/scorecard-math.ts) | categoryFor、counted、different、display、moveBranch、outline、ranking、raw、score、subtree、vendorLabel |
| [web/src/lib/scorecard-preview.ts](../web/src/lib/scorecard-preview.ts) | validatePreview |
| [web/src/lib/scorecard-report.ts](../web/src/lib/scorecard-report.ts) | ReportData、analyze、summaryText |
| [web/src/lib/scorecard.ts](../web/src/lib/scorecard.ts) | Cell、Edit、Meta、Metric、Profile、Project、Section、Sheet、Vendor、Version、cards、categories、categoryFor、counted、dateLabel、depths、different、display、documentSchema、kinds、modes、moveBranch、options、outline、ranking、raw、route、rules、score、states、subtree、uid、vendorLabel |
| [web/src/lib/task-progress.ts](../web/src/lib/task-progress.ts) | ProgressDetail、ProgressRow、Publication、dateText、pausedDays、progressGroup、progressStage、taskDate、taskOutcome、timingName |
| [web/src/lib/work-overview.ts](../web/src/lib/work-overview.ts) | History、Period、Range、TimeSelection、ViewMode、WorkFacts、WorkProduction、WorkPublication、WorkTask、at、calculate、chartRanges、compareRanges、days、eventsIn、fromInput、initialSelection、inputValue、moveUnit、nextStep、periodLabel、selectedRange、shift、shortDate、stageColor、stageNames、unitRange |

## 底层能力/中心页面/

| 文件 | 主要导出或职责 |
| --- | --- |
| [底层能力/中心页面/app.js](../底层能力/中心页面/app.js) | 内部入口 · setFocus、showCapability、viewFromHash |
| [底层能力/中心页面/index.html](../底层能力/中心页面/index.html) | 底层能力中心 · 表格组件 |
| [底层能力/中心页面/style.css](../底层能力/中心页面/style.css) | style 样式 |

## 底层能力/交互组件/src/hooks/

| 文件 | 主要导出或职责 |
| --- | --- |
| [底层能力/交互组件/src/hooks/use-mobile.ts](../底层能力/交互组件/src/hooks/use-mobile.ts) | useIsMobile |

## 底层能力/表格组件/

| 文件 | 主要导出或职责 |
| --- | --- |
| [底层能力/表格组件/index.html](../底层能力/表格组件/index.html) | 表格组件 · 交互演示 |
| [底层能力/表格组件/vite.config.js](../底层能力/表格组件/vite.config.js) | default |

## 底层能力/表格组件/src/

| 文件 | 主要导出或职责 |
| --- | --- |
| [底层能力/表格组件/src/contract.js](../底层能力/表格组件/src/contract.js) | VALUE_TYPES、coerceCell、columnsFromHeaders、createIdFactory、displayCell、fieldIndex、headerRow、importRows、isFormulaInput、locateErrors、normalizeColumns、parseCsv、readRows、toCsv |
| [底层能力/表格组件/src/data-table.tsx](../底层能力/表格组件/src/data-table.tsx) | DataColumn、DataTable、NestedTable、NestedTableProps |
| [底层能力/表格组件/src/io.js](../底层能力/表格组件/src/io.js) | buildXlsx、parseXlsx |
| [底层能力/表格组件/src/kernel.js](../底层能力/表格组件/src/kernel.js) | mountTable |
| [底层能力/表格组件/src/native-data-table.tsx](../底层能力/表格组件/src/native-data-table.tsx) | renderNativeDataTable |
| [底层能力/表格组件/src/preview.js](../底层能力/表格组件/src/preview.js) | 内部入口 · action、download、renderCommit、showNotice |
| [底层能力/表格组件/src/style.css](../底层能力/表格组件/src/style.css) | style 样式 |
