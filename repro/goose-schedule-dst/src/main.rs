// same call as goose/src/scheduler/full.rs:169-171
use chrono::{Local,Utc}; use tokio_cron_scheduler::{Job,JobScheduler};
#[tokio::main] async fn main(){
  let s=JobScheduler::new().await.unwrap(); let cron=std::env::args().nth(1).unwrap();
  let local_tz=Local::now().timezone();
  println!("start local={} cron={cron}",Local::now());
  s.add(Job::new_async_tz(&cron,local_tz,move|_,_|Box::pin(async{println!("FIRED local={} utc={}",Local::now().format("%H:%M:%S %z"),Utc::now().format("%H:%M:%S"));})).unwrap()).await.unwrap();
  s.start().await.unwrap(); tokio::time::sleep(std::time::Duration::from_secs(std::env::args().nth(2).unwrap().parse().unwrap())).await; println!("end local={}",Local::now());
}
