pub mod query;
pub mod mutation;
pub mod types;

use async_graphql::{EmptySubscription, Schema};
pub use query::Query;
pub use mutation::Mutation;

pub type ServiceSchema = Schema<Query, Mutation, EmptySubscription>;

pub fn create_schema() -> ServiceSchema {
    Schema::build(Query::default(), Mutation::default(), EmptySubscription)
        .finish()
}
