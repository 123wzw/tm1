use crate::{config::Config, graphql::ServiceSchema};

#[derive(Clone)]
pub struct AppState {
    pub workflow_engine: workflow_engine::WorkflowEngine,
    pub config: Config,
    pub schema: ServiceSchema,
}

impl AppState {
    pub fn workflow_engine(&self) -> &workflow_engine::WorkflowEngine {
        &self.workflow_engine
    }

    pub fn config(&self) -> &Config {
        &self.config
    }

    pub fn schema(&self) -> &ServiceSchema {
        &self.schema
    }
}
