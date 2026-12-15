use ava_written::{PairMode, WspBuilder};
use std::fs;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let cmd = args.get(1).map(|s| s.as_str()).unwrap_or("help");
    let result = match cmd {
        "selftest" => selftest(),
        "build" => build(&args),
        "score" => score(&args),
        _ => {
            eprintln!("usage: ava-written <selftest|build|score>");
            std::process::exit(2);
        }
    };
    if let Err(e) = result {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}

fn selftest() -> Result<(), String> {
    let mut b = WspBuilder::new(65_536, 1_000_003)?;
    b.ingest_line("FACT bird hollow => fly")?;
    b.ingest_line("PAIR adaptation fly => hollow bones")?;
    let m = b.finish()?;
    let scores = m.score(
        "Which adaptation helps a bird fly?",
        &["larger feet", "bigger eyes", "longer beaks", "hollow bones"],
    );
    if ava_written::best_index(&scores) != 3 {
        return Err("selftest failed".into());
    }
    println!("ava-written selftest: PASS");
    Ok(())
}

fn flag(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

fn build(args: &[String]) -> Result<(), String> {
    let facts = flag(args, "--facts").ok_or("--facts required")?;
    let out = flag(args, "--out").ok_or("--out required")?;
    let height: usize = flag(args, "--height")
        .unwrap_or_else(|| "65536".into())
        .parse()
        .map_err(|_| "bad height")?;
    let prime: u64 = flag(args, "--prime")
        .unwrap_or_else(|| "1000003".into())
        .parse()
        .map_err(|_| "bad prime")?;
    let mode = match flag(args, "--mode").unwrap_or_else(|| "exact".into()).as_str() {
        "exact" => PairMode::Exact,
        "folded" => PairMode::Folded,
        _ => return Err("mode must be exact or folded".into()),
    };
    let mut b = WspBuilder::new(height, prime)?;
    b.mode = mode;
    let text = fs::read_to_string(&facts).map_err(|e| e.to_string())?;
    for line in text.lines() {
        if !line.trim().is_empty() {
            b.ingest_line(line)?;
        }
    }
    let mem = b.finish()?;
    let json = serde_json::to_string_pretty(&mem).map_err(|e| e.to_string())?;
    fs::write(&out, json).map_err(|e| e.to_string())?;
    println!("built {out}");
    Ok(())
}

fn score(args: &[String]) -> Result<(), String> {
    let model = flag(args, "--model").ok_or("--model required")?;
    let question = flag(args, "--question").ok_or("--question required")?;
    let options = flag(args, "--options").ok_or("--options required")?;
    let text = fs::read_to_string(&model).map_err(|e| e.to_string())?;
    let mem: ava_written::WrittenMemory =
        serde_json::from_str(&text).map_err(|e| e.to_string())?;
    mem.validate()?;
    let opts: Vec<&str> = options.split(',').map(|s| s.trim()).collect();
    let scores = mem.score(&question, &opts);
    let verdict = mem.table_verdict(&question, &opts, 0.05, 0.35);
    println!(
        "{}",
        serde_json::json!({
            "scores": scores,
            "margin": ava_written::WrittenMemory::margin(&scores),
            "best": ava_written::best_index(&scores),
            "verdict": verdict,
            "collisions": mem.collision_stats(),
        })
    );
    Ok(())
}
