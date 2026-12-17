# Auto-scale Julia threads to available CPU cores if launched single-threaded
if Threads.nthreads() == 1 && Sys.CPU_THREADS > 1 && get(ENV, "XPALM_AUTO_THREADED", "0") != "1"
    ENV["XPALM_AUTO_THREADED"] = "1"
    proj = Base.active_project()
    cmd_args = String[Base.julia_cmd()[1], "--threads=auto"]
    proj !== nothing && push!(cmd_args, "--project=$(dirname(proj))")
    push!(cmd_args, @__FILE__)
    append!(cmd_args, ARGS)
    println("Auto-scaling Julia threads (CPU_THREADS=$(Sys.CPU_THREADS)) -> relaunching with --threads=auto...")
    flush(stdout)
    proc = run(Cmd(cmd_args))
    exit(proc.exitcode)
end

using Oxygen, HTTP, JSON3, YAML, CSV, DataFrames, Dates, PlantMeteo, XPalm, Statistics, Random

const SERVER_START_TIME = time()
const DEFAULT_PARAM_PATH = joinpath(dirname(dirname(pathof(XPalm))), "examples/xpalm_parameters.yml")
const DEFAULT_METEO_PATH = joinpath(dirname(dirname(pathof(XPalm))), "0-data/meteo.csv")
const DEFAULT_TEMPLATE_PARAMS = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
const DATA_DIR = joinpath(@__DIR__, "data")
const PUBLIC_DIR = joinpath(@__DIR__, "public")
const DB_PATH = joinpath(DATA_DIR, "workstation_db.json")
const DB_LOCK = ReentrantLock()
const CONSOLE_LOCK = ReentrantLock()
const FILE_CATEGORIES = ("blocks", "parameters", "weather", "observations", "snapshots", "scripts")

mkpath(DATA_DIR)
for cat in FILE_CATEGORIES
    mkpath(joinpath(DATA_DIR, cat))
end

gen_id() = string(rand(UInt128), base=16)
sanitize_val(v) = (ismissing(v) || (v isa AbstractFloat && !isfinite(v))) ? nothing : v
to_float(x) = (x === nothing || ismissing(x) || x == "") ? NaN : Float64(x isa Number ? x : parse(Float64, string(x)))

# =========================================================================
# STRUCTURED ERROR CLASSIFIER
# =========================================================================
struct StructuredError <: Exception
    code::String
    title::String
    message::String
    hint::String
    location::Dict{String,Any}
    auto_fix::Union{Nothing,Dict{String,Any}}
end

function classify_error(err; default_tab::String="parameters")
    if err isa StructuredError
        return Dict{String,Any}(
            "status" => "error",
            "code" => err.code,
            "title" => err.title,
            "message" => err.message,
            "hint" => err.hint,
            "location" => err.location,
            "auto_fix" => err.auto_fix
        )
    end

    msg = sprint(showerror, err)
    loc = Dict{String,Any}("tab" => default_tab)
    auto_fix = nothing
    code = "RUNTIME_ERROR"
    title = "Simulation Engine Error"
    hint = "Inspect the active parameters, weather series, or simulation dates."

    if err isa ArgumentError
        code = "ARGUMENT_ERROR"
        title = "Invalid Argument"
        if occursin("Date", msg) || occursin("date", msg)
            loc["tab"] = "weather"
            loc["field"] = "date"
            hint = "Ensure all weather dates are formatted as YYYY-MM-DD."
            auto_fix = Dict{String,Any}("type" => "sync_dates", "label" => "Sync Sim Dates to Weather")
        end
    elseif err isa KeyError
        code = "KEY_ERROR"
        title = "Missing Parameter or Column Key"
        hint = "Verify that the parameter path or weather column exists in the active configuration."
    elseif err isa BoundsError
        code = "BOUNDS_ERROR"
        title = "Index Out of Bounds"
        loc["tab"] = "weather"
        hint = "Check weather array lengths or simulation date boundaries."
    elseif err isa DomainError
        code = "DOMAIN_ERROR"
        title = "Physical Domain Error"
        hint = "A parameter or weather value is outside valid physical bounds (e.g. negative radiation or RH > 1)."
        auto_fix = Dict{String,Any}("type" => "clamp_param", "label" => "Clamp Out-of-Bounds Values")
    elseif err isa MethodError
        code = "METHOD_ERROR"
        title = "Type Mismatch in XPalm Engine"
        hint = "Ensure numeric parameters are valid numbers and required fields are populated."
    elseif occursin("No weather records match", msg)
        code = "WEATHER_DATE_MISMATCH"
        title = "Weather & Simulation Date Mismatch"
        loc["tab"] = "weather"
        loc["field"] = "date"
        hint = "Your simulation start/end dates fall outside the loaded weather records."
        auto_fix = Dict{String,Any}("type" => "sync_dates", "label" => "Fit Sim Dates to Weather")
    elseif occursin("RH", msg) || occursin("Relative Humidity", msg)
        code = "RH_OUT_OF_RANGE"
        title = "Relative Humidity Out of Range"
        loc["tab"] = "weather"
        loc["field"] = "Rh"
        hint = "XPalm requires fractional RH (0.0 to 1.0) rather than percentage (0 to 100)."
        auto_fix = Dict{String,Any}("type" => "normalize_rh", "label" => "Normalize RH (÷ 100)")
    end

    return Dict{String,Any}(
        "status" => "error",
        "code" => code,
        "title" => title,
        "message" => msg,
        "hint" => hint,
        "location" => loc,
        "auto_fix" => auto_fix
    )
end

function error_response(err; status::Int=400, default_tab::String="parameters")
    body = classify_error(err; default_tab=default_tab)
    bt = catch_backtrace()
    frames = [string(f) for f in stacktrace(bt)[1:min(6, end)]]
    body["trace"] = frames
    @warn "API error" code=body["code"] msg=body["message"] trace=frames
    return HTTP.Response(status, ["Content-Type" => "application/json"], JSON3.write(body))
end

# =========================================================================
# REQUEST & PARAMETER HELPERS
# =========================================================================
function read_body(req::HTTP.Request)
    b = req.body
    b isa AbstractString && return String(b)
    b isa AbstractVector{UInt8} && return String(b)
    hasproperty(b, :bytes) && return String(getproperty(b, :bytes))
    return Oxygen.text(req)
end

function extract_yaml_comments(filepath::AbstractString)
    docs = Dict{String,String}()
    isfile(filepath) || return docs

    stack = Tuple{Int,String}[]
    pending = String[]

    for raw_line in eachline(filepath)
        stripped = strip(raw_line)
        if isempty(stripped)
            empty!(pending)
            continue
        end
        if startswith(stripped, "#")
            comment_txt = strip(replace(stripped, r"^#+\s*" => ""))
            !isempty(comment_txt) && push!(pending, comment_txt)
            continue
        end

        m = match(r"^(\s*)([^:#\s][^:#]*?)\s*:\s*(.*)$", raw_line)
        if m !== nothing
            indent = length(m.captures[1])
            key = strip(m.captures[2])
            rest = m.captures[3]

            while !isempty(stack) && last(stack)[1] >= indent
                pop!(stack)
            end
            push!(stack, (indent, key))

            inline_comment = ""
            cm = match(r"(?:^|\s+)#\s*(.+)$", rest)
            if cm !== nothing
                inline_comment = strip(cm.captures[1])
            end

            parts = String[]
            !isempty(pending) && append!(parts, pending)
            !isempty(inline_comment) && push!(parts, inline_comment)

            if !isempty(parts)
                full_key = join([k for (_, k) in stack], ".")
                docs[full_key] = join(parts, " ")
            end
            empty!(pending)
        else
            empty!(pending)
        end
    end
    return docs
end

function find_param_val(d::AbstractDict, target_key::AbstractString, default_val)
    key_str = String(target_key)
    for (k, v) in d
        string(k) == key_str && return v
        if v isa AbstractDict
            found = find_param_val(v, key_str, nothing)
            found !== nothing && return found
        end
    end
    return default_val
end

function get_nested_param(d::AbstractDict, dot_path::AbstractString, default_val)
    parts = split(dot_path, ".")
    cur = d
    for part in parts
        if cur isa AbstractDict && haskey(cur, String(part))
            cur = cur[String(part)]
        else
            return find_param_val(d, parts[end], default_val)
        end
    end
    return cur isa Number ? cur : find_param_val(d, parts[end], default_val)
end

function set_nested_param!(d::AbstractDict, dot_path::AbstractString, val)
    parts = split(dot_path, ".")
    cur = d
    for i in 1:(length(parts)-1)
        k = String(parts[i])
        if !haskey(cur, k) || !(cur[k] isa AbstractDict)
            cur[k] = Dict{String,Any}()
        end
        cur = cur[k]
    end
    last_k = String(parts[end])
    old_v = get(cur, last_k, nothing)
    if last_k in ("LATITUDE", "ALTITUDE", "latitude", "altitude") && val isa Number
        cur[last_k] = Float64(val)
    elseif old_v isa Int64 && val isa Number
        cur[last_k] = isinteger(val) ? Int64(val) : Float64(val)
    elseif old_v isa Float64 && val isa Number
        cur[last_k] = Float64(val)
    else
        cur[last_k] = val
    end
end

function coerce_params(incoming::AbstractDict, template::AbstractDict)
    out = Dict{String,Any}()
    for (k, v) in incoming
        key = string(k)
        if key in ("LATITUDE", "ALTITUDE", "latitude", "altitude") && v isa Number
            out[key] = Float64(v)
        elseif haskey(template, key)
            out[key] = coerce_params(v, template[key])
        else
            out[key] = v isa AbstractDict ? coerce_params(v, Dict{String,Any}()) : v
        end
    end
    return out
end

coerce_params(v::Number, ::Float64) = Float64(v)
coerce_params(v::Number, ::Int64) = isinteger(v) ? Int64(v) : Float64(v)
coerce_params(v::AbstractVector, tmpl::AbstractVector) = isempty(tmpl) ? collect(v) : [coerce_params(x, tmpl[min(i, length(tmpl))]) for (i, x) in enumerate(v)]
coerce_params(v, _) = v

# =========================================================================
# DATABASE & BLOCK SCHEMA (WITH GEOMETRY + POPULATION SCHEDULE)
# =========================================================================
function default_population_schedule(planting_date::String, initial_density::Real=136)
    p_year = try
        year(Date(first(planting_date, 10)))
    catch
        2012
    end
    d0 = Float64(initial_density)
    milestones = [
        (0, 1.000, "Planting & initial stand establishment"),
        (3, 0.985, "Supplying & early consolidation"),
        (6, 0.965, "Immature-to-mature canopy closure"),
        (10, 0.935, "Peak FFB production phase"),
        (15, 0.895, "Mid-rotation Ganoderma & windfall attrition"),
        (20, 0.845, "Mature sanitation thinning"),
        (25, 0.790, "Pre-replanting stand density")
    ]
    sched = Vector{Dict{String,Any}}()
    prev_d = d0
    prev_age = 0
    for (age, factor, note) in milestones
        dens = round(d0 * factor, digits=1)
        dt_yrs = max(1, age - prev_age)
        loss_pct = age == 0 ? 0.0 : round(((prev_d - dens) / prev_d) * 100.0 / dt_yrs, digits=2)
        push!(sched, Dict{String,Any}(
            "year" => p_year + age,
            "age" => age,
            "density" => dens,
            "annual_loss_pct" => loss_pct,
            "note" => note
        ))
        prev_d = dens
        prev_age = age
    end
    return sched
end

function default_db()
    params = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
    meteo_df = CSV.read(DEFAULT_METEO_PATH, DataFrame)
    dates = Date.(first.(string.(meteo_df.date), 10))
    d_min = string(minimum(dates))
    d_max = string(maximum(dates))
    lat = Float64(find_param_val(params, "latitude", find_param_val(params, "LATITUDE", 0.97)))
    alt = Float64(find_param_val(params, "altitude", find_param_val(params, "ALTITUDE", 50.0)))

    block_id = gen_id()
    now_str = Dates.format(now(), "yyyy-mm-dd HH:MM:SS")

    block = Dict{String,Any}(
        "id" => block_id,
        "estate" => "Reference Plantation",
        "division" => "Division I",
        "code" => "BLK-001",
        "name" => "Calibration Reference Block",
        "area_ha" => 35.0,
        "planting_date" => d_min,
        "sim_start" => d_min,
        "sim_end" => d_max,
        "cultivar" => "DxP Tenera",
        "density_palms_ha" => 136,
        "soil_type" => "Mineral Ultisol",
        "latitude" => lat,
        "longitude" => 101.45,
        "altitude" => alt,
        "notes" => "Default calibration site initialized from XPalm reference dataset.",
        "geometry" => nothing,
        "population_schedule" => default_population_schedule(d_min, 136),
        "updated_at" => now_str
    )

    return Dict{String,Any}(
        "blocks" => Any[block],
        "versions" => Dict{String,Any}(block_id => Any[]),
        "observed" => Dict{String,Any}(block_id => Any[])
    )
end

function load_db()
    lock(DB_LOCK) do
        if !isfile(DB_PATH)
            db = default_db()
            open(DB_PATH, "w") do io
                JSON3.write(io, db)
            end
            return db
        end
        raw = read(DB_PATH, String)
        isempty(strip(raw)) && return default_db()
        db = JSON3.read(raw, Dict{String,Any})
        haskey(db, "observed") || (db["observed"] = Dict{String,Any}())
        haskey(db, "versions") || (db["versions"] = Dict{String,Any}())
        for b in get(db, "blocks", Any[])
            haskey(b, "geometry") || (b["geometry"] = nothing)
            if !haskey(b, "population_schedule") || b["population_schedule"] === nothing
                b["population_schedule"] = default_population_schedule(
                    string(get(b, "planting_date", "2012-01-05")),
                    get(b, "density_palms_ha", 136)
                )
            end
        end
        return db
    end
end

function save_db(db::AbstractDict)
    lock(DB_LOCK) do
        open(DB_PATH, "w") do io
            JSON3.write(io, db)
        end
    end
end

# =========================================================================
# METEO PREPARATION & RH SAFEGUARD
# =========================================================================
function prepare_meteo_df(weather_payload, sim_start_str::String="", sim_end_str::String=""; auto_normalize_rh::Bool=false)
    if weather_payload === nothing || isempty(weather_payload)
        meteo_df = CSV.read(DEFAULT_METEO_PATH, DataFrame)
    else
        weather_rows = [Dict(Symbol(k) => v for (k, v) in pairs(r)) for r in weather_payload]
        meteo_df = DataFrame(weather_rows)
    end

    meteo_df.date = Date.(first.(string.(meteo_df.date), 10))
    sort!(meteo_df, :date)

    avail_min = minimum(meteo_df.date)
    avail_max = maximum(meteo_df.date)

    if !isempty(sim_start_str)
        d_start = Date(first(sim_start_str, 10))
        filter!(row -> row.date >= d_start, meteo_df)
    end
    if !isempty(sim_end_str)
        d_end = Date(first(sim_end_str, 10))
        filter!(row -> row.date <= d_end, meteo_df)
    end

    if nrow(meteo_df) == 0
        throw(StructuredError(
            "WEATHER_DATE_MISMATCH",
            "Weather & Simulation Date Mismatch",
            "No weather records match simulation dates ($sim_start_str to $sim_end_str). Weather spans $avail_min to $avail_max.",
            "Click 'Fit Sim Dates to Weather' or fetch Open-Meteo data for this period.",
            Dict{String,Any}("tab" => "weather", "field" => "date", "row_index" => 0),
            Dict{String,Any}("type" => "sync_dates", "label" => "Fit Sim Dates to Weather")
        ))
    end

    for col in names(meteo_df)
        col in ("date", "timestep", "duration") && continue
        meteo_df[!, col] = to_float.(meteo_df[!, col])
    end

    # Server-side RH safeguard (detect percentage > 1.0)
    rh_cols = [c for c in names(meteo_df) if lowercase(c) in ("rh", "rh_min", "rh_max", "rhmin", "rhmax")]
    for col in rh_cols
        vals = meteo_df[!, col]
        for i in 1:length(vals)
            v = vals[i]
            if isfinite(v) && v > 1.0001
                if auto_normalize_rh
                    meteo_df[!, col] = vals ./ 100.0
                    break
                else
                    throw(StructuredError(
                        "RH_OUT_OF_RANGE",
                        "Relative Humidity > 1.0 Detected",
                        "Weather Tab -> Column '$(col)', Row $(i) ($(round(v, digits=2))). XPalm requires fractional RH in [0.0, 1.0], not percentage (0-100).",
                        "Use the 1-click 'Normalize RH (÷ 100)' auto-fix to convert percentage values to fractions.",
                        Dict{String,Any}(
                            "tab" => "weather",
                            "field" => col,
                            "row_index" => i - 1,
                            "date" => string(meteo_df.date[i])
                        ),
                        Dict{String,Any}("type" => "normalize_rh", "label" => "Normalize RH (÷ 100)")
                    ))
                end
            end
        end
    end

    meteo_df.duration .= Dates.Day(1)
    meteo_df.timestep .= 1:nrow(meteo_df)
    Weather(meteo_df)
    return meteo_df
end

function apply_climate_scenario(base_df::DataFrame, rain_mult::Float64, temp_delta::Float64)
    df = copy(base_df)
    for col in names(df)
        lc = lowercase(col)
        if (startswith(lc, "precip") || startswith(lc, "rain")) && rain_mult != 1.0
            df[!, col] = df[!, col] .* rain_mult
        elseif lc in ("tmin", "tmax", "t", "tmean", "t_min", "t_max", "t_mean") && temp_delta != 0.0
            df[!, col] = df[!, col] .+ temp_delta
        end
    end
    Weather(df)
    return df
end

function lookup_block_density(block::Union{Dict,Nothing}, row_date::String)
    d_default = 136.0
    block === nothing && return d_default
    d0 = Float64(get(block, "density_palms_ha", d_default))
    sched = get(block, "population_schedule", nothing)
    if sched isa AbstractVector && !isempty(sched) && length(row_date) >= 4
        yr = tryparse(Int, first(row_date, 4))
        if yr !== nothing
            chosen = d0
            best_yr = typemin(Int)
            for s in sched
                sy = tryparse(Int, string(get(s, "year", "")))
                if sy !== nothing && sy <= yr && sy >= best_yr
                    best_yr = sy
                    chosen = Float64(get(s, "density", chosen))
                end
            end
            return chosen
        end
    end
    return d0
end

function attach_yield_per_ha!(results::Dict{String,Any}, block_id_str::String; dry_matter_frac::Float64=0.48)
    plant_rows = get(results, "Plant", nothing)
    (plant_rows === nothing || isempty(plant_rows)) && return results
    haskey(plant_rows[1], "biomass_bunch_harvested") || return results

    block = nothing
    try
        db = load_db()
        for b in get(db, "blocks", Any[])
            if string(get(b, "id", "")) == block_id_str
                block = b
                break
            end
        end
    catch
    end

    by_year_kg = Dict{Int,Float64}()
    by_year_dry_t = Dict{Int,Float64}()
    by_year_ffb_t = Dict{Int,Float64}()
    by_year_events = Dict{Int,Int}()
    by_year_dens = Dict{Int,Float64}()

    for r in plant_rows
        raw_val = get(r, "biomass_bunch_harvested", nothing)
        if raw_val isa Number && isfinite(raw_val)
            dstr = string(get(r, "date", ""))
            dens = lookup_block_density(block, dstr)
            y_kg_ha = (Float64(raw_val) / 1000.0) * dens  # biomass_bunch_harvested is in g/palm
            y_dry_t = y_kg_ha / 1000.0
            y_ffb_t = y_dry_t / dry_matter_frac
            r["yield_kg_ha"] = round(y_kg_ha, digits=2)
            r["yield_t_ha"] = round(y_dry_t, digits=4)
            r["yield_ffb_t_ha"] = round(y_ffb_t, digits=4)

            if length(dstr) >= 4
                yr = tryparse(Int, first(dstr, 4))
                if yr !== nothing
                    by_year_kg[yr] = get(by_year_kg, yr, 0.0) + y_kg_ha
                    by_year_dry_t[yr] = get(by_year_dry_t, yr, 0.0) + y_dry_t
                    by_year_ffb_t[yr] = get(by_year_ffb_t, yr, 0.0) + y_ffb_t
                    by_year_dens[yr] = dens
                    if raw_val > 0
                        by_year_events[yr] = get(by_year_events, yr, 0) + 1
                    end
                end
            end
        end
    end

    if !isempty(by_year_ffb_t)
        annual_rows = Vector{Dict{String,Any}}()
        for yr in sort(collect(keys(by_year_ffb_t)))
            push!(annual_rows, Dict{String,Any}(
                "timestep" => yr,
                "date" => "$(yr)-12-31",
                "year" => yr,
                "density_palms_ha" => round(get(by_year_dens, yr, 136.0), digits=1),
                "harvest_days" => get(by_year_events, yr, 0),
                "AnnualYield_kg_ha" => round(by_year_kg[yr], digits=2),
                "AnnualYield_dry_t_ha" => round(by_year_dry_t[yr], digits=3),
                "AnnualYield_FFB_t_ha" => round(by_year_ffb_t[yr], digits=3)
            ))
        end
        results["AnnualOutput"] = annual_rows
    end

    return results
end

function compute_kpis(results::Dict{String,Any})
    kpis = Dict{String,Any}()
    for (scale, rows) in results
        isempty(rows) && continue
        sample = rows[1]
        scale_kpis = Dict{String,Any}()
        for k in keys(sample)
            k in ("timestep", "node", "date") && continue
            vals = Float64[]
            for r in rows
                v = r[k]
                v isa Number && isfinite(v) && push!(vals, Float64(v))
            end
            isempty(vals) && continue
            scale_kpis[k] = Dict(
                "min" => minimum(vals),
                "mean" => sum(vals) / length(vals),
                "max" => maximum(vals),
                "sum" => sum(vals),
                "last" => last(vals)
            )
        end
        kpis[scale] = scale_kpis
    end
    return kpis
end

function run_xpalm_core(params::Dict{String,Any}, meteo_df::DataFrame, vars_dict::Dict{Symbol,Tuple})
    palm = XPalm.Palm(parameters=deepcopy(params))
    sim = xpalm(meteo_df, DataFrame; palm=palm, vars=vars_dict)

    date_vec = string.(meteo_df.date)
    n_dates = length(date_vec)

    scale_pairs = collect(sim)
    scale_results = Vector{Pair{String,Any}}(undef, length(scale_pairs))

    Threads.@threads for idx in eachindex(scale_pairs)
        scale_name, scale_df = scale_pairs[idx]
        sort!(scale_df, [:node, :timestep])
        nrows = nrow(scale_df)
        col_names = String.(names(scale_df))
        col_vecs = [scale_df[!, c] for c in names(scale_df)]
        ts_idx = findfirst(==("timestep"), col_names)
        ts_vec = ts_idx !== nothing ? col_vecs[ts_idx] : nothing

        rows_out = Vector{Dict{String,Any}}(undef, nrows)
        for r in 1:nrows
            d = Dict{String,Any}()
            sizehint!(d, length(col_names) + 1)
            for c in eachindex(col_names)
                d[col_names[c]] = sanitize_val(col_vecs[c][r])
            end
            if ts_vec !== nothing
                ts = Int(ts_vec[r])
                d["date"] = (1 <= ts <= n_dates) ? date_vec[ts] : ""
            end
            rows_out[r] = d
        end
        scale_results[idx] = string(scale_name) => rows_out
    end

    results = Dict{String,Any}()
    for p in scale_results
        results[p.first] = p.second
    end
    return results
end

function compute_skill_metrics(obs_vec::Vector{Float64}, pred_vec::Vector{Float64})
    n = length(obs_vec)
    n == 0 && return Dict("n" => 0, "rmse" => nothing, "nrmse" => nothing, "nse" => nothing, "kge" => nothing, "r2" => nothing, "bias" => nothing)
    err = pred_vec .- obs_vec
    rmse = sqrt(mean(err .^ 2))
    obs_mean = mean(obs_vec)
    obs_std = n > 1 ? std(obs_vec) : 0.0
    pred_std = n > 1 ? std(pred_vec) : 0.0
    nrmse = obs_mean != 0 ? (rmse / abs(obs_mean)) * 100.0 : nothing
    bias = mean(err)

    ss_res = sum(err .^ 2)
    ss_tot = sum((obs_vec .- obs_mean) .^ 2)
    nse = ss_tot > 0 ? 1.0 - (ss_res / ss_tot) : nothing

    r = (obs_std > 0 && pred_std > 0) ? cor(obs_vec, pred_vec) : 0.0
    r2 = r^2
    alpha = obs_std > 0 ? pred_std / obs_std : 1.0
    beta = obs_mean != 0 ? mean(pred_vec) / obs_mean : 1.0
    kge = 1.0 - sqrt((r - 1.0)^2 + (alpha - 1.0)^2 + (beta - 1.0)^2)

    return Dict(
        "n" => n,
        "rmse" => sanitize_val(rmse),
        "nrmse" => sanitize_val(nrmse),
        "nse" => sanitize_val(nse),
        "kge" => sanitize_val(kge),
        "r2" => sanitize_val(r2),
        "bias" => sanitize_val(bias)
    )
end

function fetch_open_meteo(
    lat::Float64,
    lon::Float64,
    start_date::String,
    end_date::String;
    api_key::String="",
    model::String="best_match",
    timezone::String="auto",
    elevation::Union{Nothing,Float64}=nothing,
    normalize_rh::Bool=true
)
    today_d = Dates.today()
    d1 = Date(first(start_date, 10))
    d2 = Date(first(end_date, 10))
    d1 > d2 && error("Start date ($d1) must be on or before end date ($d2).")

    is_forecast = d2 > (today_d - Dates.Day(5))
    has_key = !isempty(strip(api_key))
    base_url = if is_forecast
        has_key ? "https://customer-api.open-meteo.com/v1/forecast" : "https://api.open-meteo.com/v1/forecast"
    else
        has_key ? "https://customer-archive-api.open-meteo.com/v1/archive" : "https://archive-api.open-meteo.com/v1/archive"
    end
    daily_vars = "temperature_2m_max,temperature_2m_min,temperature_2m_mean,relative_humidity_2m_max,relative_humidity_2m_min,relative_humidity_2m_mean,precipitation_sum,wind_speed_10m_max,shortwave_radiation_sum"

    tz_q = HTTP.escapeuri(isempty(strip(timezone)) ? "auto" : strip(timezone))
    extra_q = ""
    if !isempty(strip(model)) && strip(model) != "best_match"
        extra_q *= "&models=$(HTTP.escapeuri(strip(model)))"
    end
    if elevation !== nothing
        extra_q *= "&elevation=$(elevation)"
    end
    if has_key
        extra_q *= "&apikey=$(HTTP.escapeuri(strip(api_key)))"
    end

    url = if is_forecast
        "$(base_url)?latitude=$(lat)&longitude=$(lon)&daily=$(daily_vars)&timezone=$(tz_q)&forecast_days=16$(extra_q)"
    else
        "$(base_url)?latitude=$(lat)&longitude=$(lon)&start_date=$(d1)&end_date=$(d2)&daily=$(daily_vars)&timezone=$(tz_q)$(extra_q)"
    end

    resp = HTTP.get(url; readtimeout=30)
    data = JSON3.read(String(resp.body))
    haskey(data, :daily) || error("Open-Meteo response missing daily data.")
    daily = data.daily
    times = string.(daily.time)
    n = length(times)

    tmpl_df = CSV.read(DEFAULT_METEO_PATH, DataFrame)
    tmpl_cols = names(tmpl_df)

    get_vec(sym, fallback) = begin
        if haskey(daily, sym)
            arr = daily[sym]
            return [arr[i] === nothing ? fallback : Float64(arr[i]) for i in 1:n]
        else
            return fill(fallback, n)
        end
    end

    tmax = get_vec(:temperature_2m_max, 32.0)
    tmin = get_vec(:temperature_2m_min, 23.0)
    tmean = get_vec(:temperature_2m_mean, 27.5)
    rh_scale = normalize_rh ? 100.0 : 1.0
    rh_upper = normalize_rh ? 1.0 : 100.0
    rhmax = clamp.(get_vec(:relative_humidity_2m_max, 92.0) ./ rh_scale, 0.0, rh_upper)
    rhmin = clamp.(get_vec(:relative_humidity_2m_min, 65.0) ./ rh_scale, 0.0, rh_upper)
    rhmean = clamp.(get_vec(:relative_humidity_2m_mean, 80.0) ./ rh_scale, 0.0, rh_upper)
    precip = get_vec(:precipitation_sum, 0.0)
    wind = get_vec(:wind_speed_10m_max, 2.0) ./ 3.6
    rad = get_vec(:shortwave_radiation_sum, 18.0)

    rows = Vector{Dict{String,Any}}(undef, n)
    for i in 1:n
        row = Dict{String,Any}()
        for col in tmpl_cols
            lc = lowercase(col)
            if lc == "date"
                row[col] = times[i]
            elseif lc in ("tmax", "t_max", "tasmax")
                row[col] = round(tmax[i], digits=2)
            elseif lc in ("tmin", "t_min", "tasmin")
                row[col] = round(tmin[i], digits=2)
            elseif lc in ("t", "tmean", "t_mean", "tas")
                row[col] = round(tmean[i], digits=2)
            elseif lc in ("rh_max", "rhmax", "hursmax")
                row[col] = round(rhmax[i], digits=4)
            elseif lc in ("rh_min", "rhmin", "hursmin")
                row[col] = round(rhmin[i], digits=4)
            elseif lc in ("rh", "rh_mean", "rhmean", "hurs")
                row[col] = round(rhmean[i], digits=4)
            elseif startswith(lc, "precip") || startswith(lc, "rain") || lc == "pr"
                row[col] = round(precip[i], digits=2)
            elseif startswith(lc, "wind") || lc == "ws"
                row[col] = round(wind[i], digits=2)
            elseif lc in ("rg", "ri", "rsds", "rad", "radiation", "solar_radiation")
                row[col] = round(rad[i], digits=2)
            elseif lc == "ri_par_f"
                row[col] = round(rad[i] * 0.48, digits=3)
            else
                v0 = tmpl_df[1, col]
                row[col] = v0 isa Number ? Float64(v0) : string(v0)
            end
        end
        rows[i] = row
    end
    return rows, is_forecast ? "Open-Meteo 16-Day Forecast" : "Open-Meteo ERA5 Historical Archive"
end

function discover_variables()
    cache_path = joinpath(DATA_DIR, "variables_cache.json")
    if isfile(cache_path)
        try
            raw = JSON3.read(read(cache_path, String), Dict{String,Vector{String}})
            !isempty(raw) && return raw
        catch
        end
    end

    scene = xpalm_scene(XPalm.Palm())
    compiled = XPalm.PlantSimEngine.refresh_bindings!(scene)
    objects = Dict(obj.id.value => obj for obj in XPalm.PlantSimEngine.model_objects(scene))

    writer_counts = Dict{Tuple{Symbol,Symbol},Int}()
    for writer in XPalm.PlantSimEngine.Diagnostics.explain_writers(compiled)
        obj = objects[writer.object_id]
        val = getproperty(obj.status, writer.variable)
        val isa AbstractVector && continue
        key = (obj.scale, writer.variable)
        writer_counts[key] = get(writer_counts, key, 0) + 1
    end

    available = Dict{String,Vector{String}}()
    for ((scale, var), count) in writer_counts
        count == 1 || continue
        push!(get!(available, string(scale), String[]), string(var))
    end
    for vars in values(available)
        sort!(vars; by=lowercase)
    end
    try
        open(cache_path, "w") do io
            JSON3.write(io, available)
        end
    catch
    end
    return available
end

const CACHED_VARIABLES = discover_variables()
load_db()

# =========================================================================
# SANDBOXED JULIA CONSOLE ENVIRONMENT (MATLAB-STYLE COMMAND WINDOW)
# =========================================================================
module XPalmConsoleEnv
    using XPalm, DataFrames, Statistics, YAML, Dates
    const PlantSimEngine = XPalm.PlantSimEngine
    ans = nothing
    params = Dict{String,Any}()
    weather_df = DataFrame()
    results = Dict{String,Any}()
    kpis = Dict{String,Any}()
    active_block = Dict{String,Any}()
end

function sync_console_defaults!()
    lock(CONSOLE_LOCK) do
        try
            p = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
            df = CSV.read(DEFAULT_METEO_PATH, DataFrame)
            Core.eval(XPalmConsoleEnv, :(params = $p))
            Core.eval(XPalmConsoleEnv, :(weather_df = $df))
        catch
        end
    end
end

function summarize_workspace()
    items = Dict{String,Any}[]
    skip_names = Set([:XPalmConsoleEnv, :eval, :include, :XPalm, :PlantSimEngine, :DataFrames, :Statistics, :YAML, :Dates])
    for sym in names(XPalmConsoleEnv; all=false)
        sym in skip_names && continue
        startswith(string(sym), "#") && continue
        isdefined(XPalmConsoleEnv, sym) || continue
        val = getfield(XPalmConsoleEnv, sym)
        val isa Module && continue
        tname = string(typeof(val))
        summary = if val isa DataFrame
            "$(nrow(val))×$(ncol(val)) DataFrame"
        elseif val isa AbstractDict
            "$(length(val)) keys"
        elseif val isa AbstractArray
            "$(join(size(val), "×")) $(eltype(val))"
        elseif val isa Number || val isa Bool
            string(val)
        elseif val isa AbstractString
            length(val) > 40 ? first(val, 40) * "…" : val
        elseif val === nothing
            "nothing"
        else
            tname
        end
        push!(items, Dict{String,Any}(
            "name" => string(sym),
            "type" => length(tname) > 36 ? first(tname, 36) * "…" : tname,
            "summary" => summary
        ))
    end
    sort!(items, by=x -> x["name"])
    return items
end

function warmup_simulation()
    params = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
    meteo_df = first(CSV.read(DEFAULT_METEO_PATH, DataFrame), 5)
    meteo_df.date = Date.(first.(string.(meteo_df.date), 10))
    for col in names(meteo_df)
        col in ("date", "timestep", "duration") && continue
        meteo_df[!, col] = to_float.(meteo_df[!, col])
    end
    meteo_df.duration .= Dates.Day(1)
    meteo_df.timestep .= 1:nrow(meteo_df)
    Weather(meteo_df)
    palm = XPalm.Palm(parameters=params)
    xpalm(meteo_df, DataFrame; palm=palm, vars=Dict(:Scene => (:lai,)))
    sync_console_defaults!()
    println("ClimSmart XPalm Studio engine compiled and ready (threads = ", Threads.nthreads(), ").")
    flush(stdout)
end

warmup_simulation()

# =========================================================================
# STATIC ASSETS & CORE HEALTH / STATE ENDPOINTS
# =========================================================================
@get "/assets/{filename}" function(req::HTTP.Request, filename::String)
    safe_name = basename(filename)
    fpath = joinpath(PUBLIC_DIR, "assets", safe_name)
    isfile(fpath) || return HTTP.Response(404, "Asset not found")
    return file(fpath)
end

@get "/clim-smart-op-logo.png" function()
    return file(joinpath(PUBLIC_DIR, "clim-smart-op-logo.png"))
end

@get "/favicon.ico" function()
    return file(joinpath(PUBLIC_DIR, "clim-smart-op-logo.png"))
end

@get "/docs/docs/schema" function()
    return Oxygen.getschema()
end

@get "/" function()
    return file(joinpath(PUBLIC_DIR, "index.html"))
end

@get "/api/health" function()
    return Dict(
        "status" => "ok",
        "threads" => Threads.nthreads(),
        "julia_version" => string(VERSION),
        "xpalm_ready" => true,
        "uptime_sec" => round(time() - SERVER_START_TIME, digits=1)
    )
end

@get "/api/defaults" function()
    try
        params = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
        param_docs = extract_yaml_comments(DEFAULT_PARAM_PATH)
        meteo_df = CSV.read(DEFAULT_METEO_PATH, DataFrame)
        meteo_df.date = string.(meteo_df.date)
        rows = [Dict(string(k) => sanitize_val(v) for (k, v) in pairs(row)) for row in eachrow(meteo_df)]
        return Dict(
            "parameters" => params,
            "parameter_docs" => param_docs,
            "weather" => rows,
            "threads" => Threads.nthreads()
        )
    catch err
        return error_response(err; status=500)
    end
end

@get "/api/variables" function()
    return CACHED_VARIABLES
end

@get "/api/state" function()
    try
        db = load_db()
        version_summaries = Dict{String,Any}()
        for (bid, vlist) in get(db, "versions", Dict{String,Any}())
            version_summaries[string(bid)] = [
                Dict(
                    "id" => v["id"],
                    "block_id" => get(v, "block_id", string(bid)),
                    "version_tag" => v["version_tag"],
                    "label" => v["label"],
                    "notes" => get(v, "notes", ""),
                    "created_at" => v["created_at"],
                    "planting_date" => get(v, "planting_date", ""),
                    "sim_start" => get(v, "sim_start", ""),
                    "sim_end" => get(v, "sim_end", ""),
                    "parameters" => get(v, "parameters", Dict()),
                    "variables" => get(v, "variables", Dict()),
                    "weather_summary" => get(v, "weather_summary", Dict()),
                    "kpis" => get(v, "kpis", Dict())
                ) for v in vlist
            ]
        end
        return Dict(
            "blocks" => get(db, "blocks", Any[]),
            "versions" => version_summaries,
            "observed" => get(db, "observed", Dict{String,Any}()),
            "last_simulation" => get(db, "last_simulation", nothing)
        )
    catch err
        return error_response(err; status=500, default_tab="site-library")
    end
end

@post "/api/blocks" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        db = load_db()
        blocks = db["blocks"]
        now_str = Dates.format(now(), "yyyy-mm-dd HH:MM:SS")

        haskey(payload, "geometry") || (payload["geometry"] = nothing)
        if !haskey(payload, "population_schedule") || payload["population_schedule"] === nothing
            payload["population_schedule"] = default_population_schedule(
                string(get(payload, "planting_date", "2012-01-05")),
                get(payload, "density_palms_ha", 136)
            )
        end

        bid = get(payload, "id", "")
        if isempty(string(bid))
            bid = gen_id()
            payload["id"] = bid
            payload["updated_at"] = now_str
            push!(blocks, payload)
            db["versions"][bid] = Any[]
            db["observed"][bid] = Any[]
        else
            payload["updated_at"] = now_str
            idx = findfirst(b -> string(b["id"]) == string(bid), blocks)
            if idx !== nothing
                blocks[idx] = payload
            else
                push!(blocks, payload)
                haskey(db["versions"], string(bid)) || (db["versions"][string(bid)] = Any[])
                haskey(db["observed"], string(bid)) || (db["observed"][string(bid)] = Any[])
            end
        end

        save_db(db)
        return Dict("status" => "ok", "block" => payload)
    catch err
        return error_response(err; default_tab="site-library")
    end
end

@post "/api/blocks/delete" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        bid = string(payload["id"])
        db = load_db()
        filter!(b -> string(b["id"]) != bid, db["blocks"])
        delete!(db["versions"], bid)
        delete!(db["observed"], bid)
        if isempty(db["blocks"])
            db = default_db()
        end
        save_db(db)
        return Dict("status" => "ok")
    catch err
        return error_response(err; default_tab="site-library")
    end
end

@post "/api/observed" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        bid = string(payload["block_id"])
        rows = get(payload, "rows", Any[])
        db = load_db()
        haskey(db, "observed") || (db["observed"] = Dict{String,Any}())
        db["observed"][bid] = rows
        save_db(db)
        return Dict("status" => "ok", "count" => length(rows))
    catch err
        return error_response(err; default_tab="validation")
    end
end

@post "/api/weather/fetch" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        lat = Float64(payload["latitude"])
        lon = Float64(payload["longitude"])
        s_date = string(payload["start_date"])
        e_date = string(payload["end_date"])
        api_key = string(get(payload, "api_key", ""))
        model = string(get(payload, "model", "best_match"))
        timezone = string(get(payload, "timezone", "auto"))
        elev_raw = get(payload, "elevation", nothing)
        elev = (elev_raw === nothing || elev_raw == "") ? nothing : Float64(elev_raw)
        norm_rh = Bool(get(payload, "normalize_rh", true))
        rows, source_label = fetch_open_meteo(
            lat, lon, s_date, e_date;
            api_key=api_key, model=model, timezone=timezone, elevation=elev, normalize_rh=norm_rh
        )
        tier_tag = isempty(strip(api_key)) ? "Free Tier" : "Commercial API"
        return Dict("status" => "ok", "weather" => rows, "source" => "$(source_label) ($(model), $(tier_tag))", "count" => length(rows))
    catch err
        return error_response(err; default_tab="weather")
    end
end

@post "/api/versions" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        bid = string(payload["block_id"])
        db = load_db()
        haskey(db["versions"], bid) || (db["versions"][bid] = Any[])

        vid = gen_id()
        snapshot = Dict{String,Any}(
            "id" => vid,
            "block_id" => bid,
            "version_tag" => get(payload, "version_tag", "v1.0"),
            "label" => get(payload, "label", "Snapshot"),
            "notes" => get(payload, "notes", ""),
            "created_at" => Dates.format(now(), "yyyy-mm-dd HH:MM:SS"),
            "planting_date" => get(payload, "planting_date", ""),
            "sim_start" => get(payload, "sim_start", ""),
            "sim_end" => get(payload, "sim_end", ""),
            "parameters" => get(payload, "parameters", Dict()),
            "variables" => get(payload, "variables", Dict()),
            "weather" => get(payload, "weather", Any[]),
            "weather_summary" => get(payload, "weather_summary", Dict()),
            "kpis" => get(payload, "kpis", Dict()),
            "results" => get(payload, "results", Dict())
        )

        pushfirst!(db["versions"][bid], snapshot)
        if length(db["versions"][bid]) > 30
            resize!(db["versions"][bid], 30)
        end
        save_db(db)

        return Dict("status" => "ok", "id" => vid)
    catch err
        return error_response(err)
    end
end

@post "/api/versions/get" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        bid = string(payload["block_id"])
        vid = string(payload["id"])
        db = load_db()
        vlist = get(db["versions"], bid, Any[])
        idx = findfirst(v -> string(v["id"]) == vid, vlist)
        idx === nothing && error("Version snapshot not found.")
        return Dict("status" => "ok", "version" => vlist[idx])
    catch err
        return error_response(err; status=404)
    end
end

@post "/api/versions/delete" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        bid = string(payload["block_id"])
        vid = string(payload["id"])
        db = load_db()
        if haskey(db["versions"], bid)
            filter!(v -> string(v["id"]) != vid, db["versions"][bid])
            save_db(db)
        end
        return Dict("status" => "ok")
    catch err
        return error_response(err)
    end
end

@post "/api/simulate" function(req::HTTP.Request)
    try
        t0 = time()
        payload = JSON3.read(read_body(req))
        params = coerce_params(payload.parameters, DEFAULT_TEMPLATE_PARAMS)

        sim_start_str = haskey(payload, :sim_start) ? string(payload.sim_start) : ""
        sim_end_str = haskey(payload, :sim_end) ? string(payload.sim_end) : ""
        block_id_str = haskey(payload, :block_id) ? string(payload.block_id) : ""
        auto_norm = haskey(payload, :auto_normalize_rh) ? Bool(payload.auto_normalize_rh) : false
        meteo_df = prepare_meteo_df(payload.weather, sim_start_str, sim_end_str; auto_normalize_rh=auto_norm)

        vars_dict = Dict{Symbol,Tuple}()
        for (scale_key, var_list) in pairs(payload.variables)
            isempty(var_list) && continue
            vars_dict[Symbol(scale_key)] = Tuple(Symbol.(var_list))
        end

        results = run_xpalm_core(params, meteo_df, vars_dict)
        attach_yield_per_ha!(results, block_id_str)
        kpis = compute_kpis(results)
        elapsed_sec = round(time() - t0, digits=3)
        weather_summary = Dict(
            "rows" => nrow(meteo_df),
            "start_date" => string(minimum(meteo_df.date)),
            "end_date" => string(maximum(meteo_df.date))
        )

        # Persist last simulation & sync Julia Console asynchronously so HTTP response is immediate
        weather_snapshot = haskey(payload, :weather) ? JSON3.read(JSON3.write(payload.weather), Any) : Any[]
        @async begin
            try
                db = load_db()
                db["last_simulation"] = Dict{String,Any}(
                    "block_id" => block_id_str,
                    "sim_start" => sim_start_str,
                    "sim_end" => sim_end_str,
                    "parameters" => params,
                    "weather" => weather_snapshot,
                    "results" => Dict{String,Any}(k => v for (k, v) in results if k in ("Scene", "Soil", "Plant", "AnnualOutput") || (v isa AbstractVector && length(v) <= 20000)),
                    "kpis" => kpis,
                    "weather_summary" => weather_summary,
                    "elapsed_sec" => elapsed_sec,
                    "updated_at" => Dates.format(now(), "yyyy-mm-dd HH:MM:SS")
                )
                save_db(db)
            catch
            end
            lock(CONSOLE_LOCK) do
                try
                    res_df_map = Dict{String,DataFrame}(
                        k => DataFrame([Dict(Symbol(ck) => cv for (ck, cv) in r) for r in rows])
                        for (k, rows) in results if !isempty(rows)
                    )
                    Core.eval(XPalmConsoleEnv, :(params = $(deepcopy(params))))
                    Core.eval(XPalmConsoleEnv, :(weather_df = $(copy(meteo_df))))
                    Core.eval(XPalmConsoleEnv, :(results = $res_df_map))
                    Core.eval(XPalmConsoleEnv, :(kpis = $(deepcopy(kpis))))
                catch
                end
            end
        end

        return Dict(
            "status" => "ok",
            "results" => results,
            "kpis" => kpis,
            "elapsed_sec" => elapsed_sec,
            "threads_used" => Threads.nthreads(),
            "weather_summary" => weather_summary
        )
    catch err
        return error_response(err)
    end
end

# =========================================================================
# 1. MULTI-THREADED G x E x M FACTORIAL SWEEP ENGINE
# =========================================================================
@post "/api/factorial" function(req::HTTP.Request)
    try
        t0 = time()
        payload = JSON3.read(read_body(req))
        template_params = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
        base_params = coerce_params(payload.parameters, template_params)

        sim_start_str = haskey(payload, :sim_start) ? string(payload.sim_start) : ""
        sim_end_str = haskey(payload, :sim_end) ? string(payload.sim_end) : ""
        base_meteo = prepare_meteo_df(payload.weather, sim_start_str, sim_end_str)

        target_scale = string(payload.target_scale)
        target_var = string(payload.target_variable)
        vars_dict = Dict{Symbol,Tuple}(
            Symbol(target_scale) => (Symbol(target_var),),
            :Scene => (:lai,),
            :Plant => (:biomass_bunch_harvested, :leaf_area),
            :Soil => (:ftsw,)
        )
        existing = collect(get(vars_dict, Symbol(target_scale), ()))
        Symbol(target_var) in existing || push!(existing, Symbol(target_var))
        vars_dict[Symbol(target_scale)] = Tuple(existing)

        axes = payload.axes
        param_combos = [Dict{String,Any}()]
        for ax in axes
            path = string(ax.path)
            vals = collect(ax.values)
            isempty(vals) && continue
            next_combos = Dict{String,Any}[]
            for combo in param_combos, v in vals
                c = copy(combo)
                c[path] = v
                push!(next_combos, c)
            end
            param_combos = next_combos
        end

        climates = collect(payload.climates)
        if isempty(climates)
            climates = [Dict("name" => "Baseline", "rain_mult" => 1.0, "temp_delta" => 0.0)]
        end

        treatments = Tuple{Int,Dict{String,Any},Any}[]
        tid = 1
        for p_combo in param_combos, clim in climates
            push!(treatments, (tid, p_combo, clim))
            tid += 1
        end

        length(treatments) > 120 && error("Factorial grid has $(length(treatments)) combinations (max 120 per batch).")

        climate_dfs = Dict{String,DataFrame}()
        for clim in climates
            cname = string(clim.name)
            climate_dfs[cname] = apply_climate_scenario(base_meteo, Float64(clim.rain_mult), Float64(clim.temp_delta))
        end

        n_treat = length(treatments)
        matrix_rows = Vector{Dict{String,Any}}(undef, n_treat)
        series_list = Vector{Dict{String,Any}}(undef, n_treat)

        Threads.@threads for idx in 1:n_treat
            (id_num, p_combo, clim) = treatments[idx]
            p_run = deepcopy(base_params)
            for (dot_p, val) in p_combo
                set_nested_param!(p_run, dot_p, val)
            end
            cname = string(clim.name)
            m_df = climate_dfs[cname]

            res = run_xpalm_core(p_run, m_df, vars_dict)
            kpis = compute_kpis(res)

            s_rows = get(res, target_scale, Any[])
            by_date = Dict{String,Vector{Float64}}()
            for r in s_rows
                v = get(r, target_var, nothing)
                v isa Number && isfinite(v) || continue
                push!(get!(by_date, string(r["date"]), Float64[]), Float64(v))
            end
            sorted_d = sort!(collect(keys(by_date)))
            pts = [[d, sanitize_val(mean(by_date[d]))] for d in sorted_d]

            p_label = isempty(p_combo) ? "Default" : join(["$(split(k, '.')[end])=$(v)" for (k, v) in p_combo], ", ")
            full_label = "T$(id_num): $(p_label) | $(cname)"

            row_out = Dict{String,Any}(
                "treatment" => "T$(id_num)",
                "climate" => cname,
                "label" => full_label,
                "target_mean" => get(get(get(kpis, target_scale, Dict()), target_var, Dict()), "mean", nothing),
                "target_max" => get(get(get(kpis, target_scale, Dict()), target_var, Dict()), "max", nothing),
                "target_last" => get(get(get(kpis, target_scale, Dict()), target_var, Dict()), "last", nothing),
                "max_lai" => get(get(get(kpis, "Scene", Dict()), "lai", Dict()), "max", nothing),
                "final_bunch" => get(get(get(kpis, "Plant", Dict()), "biomass_bunch_harvested", Dict()), "last", nothing),
                "min_ftsw" => get(get(get(kpis, "Soil", Dict()), "ftsw", Dict()), "min", nothing)
            )
            for (dot_p, val) in p_combo
                row_out[split(dot_p, ".")[end]] = val
            end

            matrix_rows[idx] = row_out
            series_list[idx] = Dict("name" => full_label, "data" => pts)
        end

        return Dict(
            "status" => "ok",
            "elapsed_sec" => round(time() - t0, digits=2),
            "threads_used" => Threads.nthreads(),
            "matrix" => matrix_rows,
            "series" => series_list
        )
    catch err
        return error_response(err; default_tab="factorial")
    end
end

# =========================================================================
# 2. 3-STAGE HYBRID AUTO-CALIBRATION ENGINE (LHS + ADAPTIVE DE + NELDER-MEAD)
# =========================================================================
@post "/api/calibrate" function(req::HTTP.Request)
    try
        t0 = time()
        payload = JSON3.read(read_body(req))
        template_params = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
        base_params = coerce_params(payload.parameters, template_params)

        sim_start_str = haskey(payload, :sim_start) ? string(payload.sim_start) : ""
        sim_end_str = haskey(payload, :sim_end) ? string(payload.sim_end) : ""
        meteo_df = prepare_meteo_df(payload.weather, sim_start_str, sim_end_str)

        objective = haskey(payload, :objective) ? lowercase(string(payload.objective)) : "nrmse"
        pop_size = clamp(Int(get(payload, :pop_size, 12)), 6, 30)
        generations = clamp(Int(get(payload, :generations, 10)), 2, 30)

        # Support multi-target joint calibration OR single target fallback
        targets = Tuple{String,String}[]
        if haskey(payload, :targets) && !isempty(payload.targets)
            for t in payload.targets
                push!(targets, (string(t.scale), string(t.variable)))
            end
        else
            push!(targets, (string(payload.target_scale), string(payload.target_variable)))
        end

        obs_rows = collect(payload.observed)
        target_obs = Dict{Tuple{String,String},Dict{String,Float64}}()
        vars_builder = Dict{Symbol,Vector{Symbol}}()

        for (sc, vr) in targets
            obs_map = Dict{String,Float64}()
            for r in obs_rows
                string(r.scale) == sc && string(r.variable) == vr || continue
                v = to_float(r.value)
                isfinite(v) && (obs_map[first(string(r.date), 10)] = v)
            end
            length(obs_map) < 2 && throw(StructuredError(
                "CALIBRATION_OBS_MISSING",
                "Insufficient Observed Data for $(sc).$(vr)",
                "Need at least 2 observed points matching $(sc).$(vr) for calibration.",
                "Add or import field observations in the Validation tab before running auto-calibration.",
                Dict{String,Any}("tab" => "validation", "field" => "$(sc).$(vr)"),
                nothing
            ))
            target_obs[(sc, vr)] = obs_map
            push!(get!(vars_builder, Symbol(sc), Symbol[]), Symbol(vr))
        end

        vars_dict = Dict{Symbol,Tuple}(k => Tuple(unique(v)) for (k, v) in vars_builder)

        specs = collect(payload.param_specs)
        isempty(specs) && error("Select at least 1 parameter with [min, max] bounds to calibrate.")
        dim = length(specs)
        paths = [string(s.path) for s in specs]
        lb = [Float64(s.min) for s in specs]
        ub = [Float64(s.max) for s in specs]
        for j in 1:dim
            lb[j] < ub[j] || error("Invalid bounds for $(paths[j]): min ($(lb[j])) must be strictly less than max ($(ub[j])).")
        end

        function eval_candidate(vec::Vector{Float64}; collect_parity::Bool=false)
            p_try = deepcopy(base_params)
            for j in 1:dim
                set_nested_param!(p_try, paths[j], vec[j])
            end
            res = try
                run_xpalm_core(p_try, meteo_df, vars_dict)
            catch sim_err
                collect_parity && rethrow(sim_err)
                return (1e9, Dict{String,Any}(), Dict{String,Any}(), Dict{String,Any}())
            end

            local per_target = Dict{String,Any}()
            local target_losses = Float64[]
            local parity = Dict{String,Any}()
            local all_obs = Float64[]
            local all_pred = Float64[]

            for (sc, vr) in targets
                obs_map = target_obs[(sc, vr)]
                s_rows = get(res, sc, Any[])
                pred_map = Dict{String,Vector{Float64}}()
                for r in s_rows
                    d = string(r["date"])
                    haskey(obs_map, d) || continue
                    v = get(r, vr, nothing)
                    v isa Number && isfinite(v) && push!(get!(pred_map, d, Float64[]), Float64(v))
                end

                obs_v = Float64[]
                pred_v = Float64[]
                dates_v = String[]
                for d in sort!(collect(keys(obs_map)))
                    if haskey(pred_map, d) && !isempty(pred_map[d])
                        push!(obs_v, obs_map[d])
                        push!(pred_v, mean(pred_map[d]))
                        push!(dates_v, d)
                    end
                end
                length(obs_v) < 2 && return (1e9, Dict{String,Any}(), Dict{String,Any}(), Dict{String,Any}())

                m = compute_skill_metrics(obs_v, pred_v)
                t_key = "$(sc).$(vr)"
                per_target[t_key] = m
                append!(all_obs, obs_v)
                append!(all_pred, pred_v)

                if collect_parity
                    parity[t_key] = [
                        Dict("date" => dates_v[k], "obs" => obs_v[k], "pred" => round(pred_v[k], digits=4))
                        for k in 1:length(dates_v)
                    ]
                end

                t_loss = if objective == "nse" && m["nse"] !== nothing
                    1.0 - Float64(m["nse"])
                elseif objective == "kge" && m["kge"] !== nothing
                    1.0 - Float64(m["kge"])
                elseif objective == "nrmse" || length(targets) > 1
                    m["nrmse"] !== nothing ? Float64(m["nrmse"]) / 100.0 : Float64(m["rmse"])
                else
                    Float64(m["rmse"])
                end
                push!(target_losses, isfinite(t_loss) ? t_loss : 1e9)
            end

            agg_loss = mean(target_losses)
            primary_key = "$(targets[1][1]).$(targets[1][2])"
            agg_metrics = length(targets) == 1 ? per_target[primary_key] : compute_skill_metrics(all_obs, all_pred)
            return (isfinite(agg_loss) ? agg_loss : 1e9, agg_metrics, per_target, parity)
        end

        # Baseline skill before optimization
        init_vec = [Float64(get_nested_param(base_params, p, (lb[i] + ub[i]) / 2)) for (i, p) in enumerate(paths)]
        init_vec = clamp.(init_vec, lb, ub)
        (init_loss, init_metrics, init_per_target, init_parity) = eval_candidate(init_vec; collect_parity=true)
        if isempty(init_per_target)
            sim_dates = string.(meteo_df.date)
            s_min = isempty(sim_dates) ? "N/A" : first(sim_dates)
            s_max = isempty(sim_dates) ? "N/A" : last(sim_dates)
            throw(StructuredError(
                "CALIBRATION_DATE_MISMATCH",
                "Observed Dates Do Not Overlap Simulation Window",
                "Fewer than 2 observed data points match the simulated dates ($s_min to $s_max).",
                "Adjust the Model Time Span in the top toolbar or update observation dates in the Field Obs tab.",
                Dict{String,Any}("tab" => "calibration", "sim_start" => s_min, "sim_end" => s_max),
                nothing
            ))
        end

        rng = MersenneTwister(42)

        # -----------------------------------------------------------------
        # STAGE 1: Global Latin Hypercube Screening (4 * pop_size)
        # -----------------------------------------------------------------
        n_lhs = 4 * pop_size
        lhs_pop = [Vector{Float64}(undef, dim) for _ in 1:n_lhs]
        for j in 1:dim
            perm = randperm(rng, n_lhs)
            for i in 1:n_lhs
                u = (perm[i] - 1 + rand(rng)) / n_lhs
                lhs_pop[i][j] = lb[j] + u * (ub[j] - lb[j])
            end
        end
        lhs_pop[1] = copy(init_vec)

        lhs_losses = fill(1e9, n_lhs)
        lhs_metrics = Vector{Dict{String,Any}}(undef, n_lhs)
        Threads.@threads for i in 1:n_lhs
            (l, m, _, _) = eval_candidate(lhs_pop[i])
            lhs_losses[i] = l
            lhs_metrics[i] = m
        end

        sorted_lhs = sortperm(lhs_losses)
        pop = [copy(lhs_pop[idx]) for idx in sorted_lhs[1:pop_size]]
        losses = [lhs_losses[idx] for idx in sorted_lhs[1:pop_size]]
        metrics_pop = [lhs_metrics[idx] for idx in sorted_lhs[1:pop_size]]

        archive_vecs = copy(lhs_pop)
        archive_losses = copy(lhs_losses)

        history = Dict{String,Any}[]
        best_idx = argmin(losses)
        push!(history, Dict(
            "gen" => 0,
            "stage" => "Stage 1: LHS Screening",
            "loss" => sanitize_val(losses[best_idx]),
            "init_loss" => sanitize_val(init_loss),
            "metrics" => metrics_pop[best_idx]
        ))

        # -----------------------------------------------------------------
        # STAGE 2: Adaptive Differential Evolution (DE/best/1/bin)
        # -----------------------------------------------------------------
        for g in 1:generations
            frac = g / max(1, generations)
            F_mut = 0.85 - 0.40 * frac
            CR = 0.90 - 0.20 * frac
            g_best = pop[argmin(losses)]

            trials = Vector{Vector{Float64}}(undef, pop_size)
            for i in 1:pop_size
                idxs = filter(x -> x != i, 1:pop_size)
                r1, r2 = idxs[randperm(rng, length(idxs))[1:2]]
                j_rand = rand(rng, 1:dim)
                trial = copy(pop[i])
                for j in 1:dim
                    if rand(rng) < CR || j == j_rand
                        v_mut = g_best[j] + F_mut * (pop[r1][j] - pop[r2][j])
                        trial[j] = clamp(v_mut, lb[j], ub[j])
                    end
                end
                trials[i] = trial
            end

            trial_losses = fill(1e9, pop_size)
            trial_metrics = Vector{Dict{String,Any}}(undef, pop_size)
            Threads.@threads for i in 1:pop_size
                (l, m, _, _) = eval_candidate(trials[i])
                trial_losses[i] = l
                trial_metrics[i] = m
            end

            for i in 1:pop_size
                push!(archive_vecs, trials[i])
                push!(archive_losses, trial_losses[i])
                if trial_losses[i] <= losses[i]
                    pop[i] = trials[i]
                    losses[i] = trial_losses[i]
                    metrics_pop[i] = trial_metrics[i]
                end
            end

            best_idx = argmin(losses)
            push!(history, Dict(
                "gen" => g,
                "stage" => "Stage 2: Adaptive DE",
                "loss" => sanitize_val(losses[best_idx]),
                "metrics" => metrics_pop[best_idx]
            ))
        end

        # -----------------------------------------------------------------
        # STAGE 3: Local Coordinate Pattern Polishing
        # -----------------------------------------------------------------
        best_idx = argmin(losses)
        best_vec = copy(pop[best_idx])
        best_loss = losses[best_idx]
        best_m = metrics_pop[best_idx]

        for step_frac in (0.04, 0.015, 0.004)
            probes = Vector{Tuple{Int,Vector{Float64}}}()
            for j in 1:dim
                delta = step_frac * (ub[j] - lb[j])
                for sgn in (-1.0, 1.0)
                    cand = copy(best_vec)
                    cand[j] = clamp(cand[j] + sgn * delta, lb[j], ub[j])
                    push!(probes, (j, cand))
                end
            end
            probe_losses = fill(1e9, length(probes))
            probe_metrics = Vector{Dict{String,Any}}(undef, length(probes))
            Threads.@threads for k in 1:length(probes)
                (l, m, _, _) = eval_candidate(probes[k][2])
                probe_losses[k] = l
                probe_metrics[k] = m
            end
            p_best = argmin(probe_losses)
            if probe_losses[p_best] < best_loss
                best_loss = probe_losses[p_best]
                best_vec = probes[p_best][2]
                best_m = probe_metrics[p_best]
            end
        end

        push!(history, Dict(
            "gen" => generations + 1,
            "stage" => "Stage 3: Local Polish",
            "loss" => sanitize_val(best_loss),
            "metrics" => best_m
        ))

        (_, best_metrics_final, best_per_target, best_parity) = eval_candidate(best_vec; collect_parity=true)

        # Parameter identifiability from top 25% archived candidates
        top_n = max(3, Int(ceil(0.25 * length(archive_losses))))
        top_idxs = sortperm(archive_losses)[1:top_n]
        identifiability = Dict{String,Any}[]
        best_params = deepcopy(base_params)
        fitted_summary = Dict{String,Any}[]

        for j in 1:dim
            val_rounded = round(best_vec[j], sigdigits=5)
            set_nested_param!(best_params, paths[j], val_rounded)
            span = max(1e-9, ub[j] - lb[j])
            top_vals = [archive_vecs[idx][j] for idx in top_idxs]
            rel_spread = std(top_vals) / span
            ident_score = clamp(1.0 - rel_spread * 2.0, 0.0, 1.0)

            push!(fitted_summary, Dict(
                "path" => paths[j],
                "initial" => round(init_vec[j], sigdigits=5),
                "calibrated" => val_rounded,
                "min" => lb[j],
                "max" => ub[j],
                "identifiability" => round(ident_score, digits=3)
            ))
            push!(identifiability, Dict(
                "parameter" => split(paths[j], ".")[end],
                "path" => paths[j],
                "identifiability" => round(ident_score, digits=3),
                "top_std_pct" => round(rel_spread * 100.0, digits=1)
            ))
        end

        return Dict(
            "status" => "ok",
            "elapsed_sec" => round(time() - t0, digits=2),
            "total_evaluations" => length(archive_losses) + 3 * 2 * dim,
            "initial_metrics" => init_metrics,
            "best_metrics" => best_metrics_final,
            "initial_per_target" => init_per_target,
            "best_per_target" => best_per_target,
            "initial_parity" => init_parity,
            "best_parity" => best_parity,
            "identifiability" => identifiability,
            "fitted" => fitted_summary,
            "best_parameters" => best_params,
            "convergence_history" => history,
            "history" => history
        )
    catch err
        return error_response(err; default_tab="calibration")
    end
end

# =========================================================================
# 3. GLOBAL SENSITIVITY ANALYSIS (SOBOL S1/ST & MORRIS SCREENING)
# =========================================================================
@post "/api/sensitivity" function(req::HTTP.Request)
    try
        t0 = time()
        payload = JSON3.read(read_body(req))
        template_params = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
        base_params = coerce_params(payload.parameters, template_params)

        sim_start_str = haskey(payload, :sim_start) ? string(payload.sim_start) : ""
        sim_end_str = haskey(payload, :sim_end) ? string(payload.sim_end) : ""
        meteo_df = prepare_meteo_df(payload.weather, sim_start_str, sim_end_str)

        target_scale = string(payload.target_scale)
        target_var = string(payload.target_variable)
        target_stat = haskey(payload, :target_stat) ? string(payload.target_stat) : "last"
        n_base = clamp(Int(get(payload, :n_samples, 16)), 8, 64)

        specs = collect(payload.param_specs)
        length(specs) < 2 && error("Select at least 2 parameters for global sensitivity analysis.")
        k = length(specs)
        paths = [string(s.path) for s in specs]
        lb = [Float64(s.min) for s in specs]
        ub = [Float64(s.max) for s in specs]
        for j in 1:k
            lb[j] < ub[j] || error("Invalid bounds for $(paths[j]): min ($(lb[j])) must be strictly less than max ($(ub[j])).")
        end

        vars_dict = Dict{Symbol,Tuple}(Symbol(target_scale) => (Symbol(target_var),))

        function eval_scalar(vec::Vector{Float64})
            p_try = deepcopy(base_params)
            for j in 1:k
                set_nested_param!(p_try, paths[j], vec[j])
            end
            res = run_xpalm_core(p_try, meteo_df, vars_dict)
            kpis = compute_kpis(res)
            v = get(get(get(kpis, target_scale, Dict()), target_var, Dict()), target_stat, NaN)
            return v === nothing ? NaN : Float64(v)
        end

        rng = MersenneTwister(123)
        A = [lb .+ rand(rng, k) .* (ub .- lb) for _ in 1:n_base]
        B = [lb .+ rand(rng, k) .* (ub .- lb) for _ in 1:n_base]

        total_runs = n_base * (k + 2)
        design_vecs = Vector{Vector{Float64}}(undef, total_runs)
        for i in 1:n_base
            design_vecs[i] = A[i]
            design_vecs[n_base + i] = B[i]
            for j in 1:k
                ab = copy(A[i])
                ab[j] = B[i][j]
                design_vecs[(1 + j) * n_base + i] = ab
            end
        end

        y_all = fill(NaN, total_runs)
        Threads.@threads for idx in 1:total_runs
            y_all[idx] = eval_scalar(design_vecs[idx])
        end

        yA = y_all[1:n_base]
        yB = y_all[(n_base+1):(2*n_base)]
        y_combined = filter(isfinite, vcat(yA, yB))
        raw_var = length(y_combined) > 1 ? var(y_combined) : 0.0
        zero_variance = !(isfinite(raw_var) && raw_var > 1e-12)
        var_y = zero_variance ? 1.0 : raw_var
        output_stats = if isempty(y_combined)
            Dict("n_valid" => 0, "min" => nothing, "max" => nothing, "mean" => nothing, "std" => nothing, "zero_variance" => true)
        else
            Dict(
                "n_valid" => length(y_combined),
                "min" => round(minimum(y_combined), sigdigits=5),
                "max" => round(maximum(y_combined), sigdigits=5),
                "mean" => round(mean(y_combined), sigdigits=5),
                "std" => round(sqrt(raw_var), sigdigits=5),
                "zero_variance" => zero_variance
            )
        end

        indices = Dict{String,Any}[]
        for j in 1:k
            yAB = y_all[((1 + j) * n_base + 1):((2 + j) * n_base)]
            valid_idx = [i for i in 1:n_base if isfinite(yA[i]) && isfinite(yB[i]) && isfinite(yAB[i])]
            if isempty(valid_idx)
                push!(indices, Dict("parameter" => split(paths[j], ".")[end], "path" => paths[j], "S1" => 0.0, "ST" => 0.0, "interaction" => 0.0, "mu_star" => 0.0))
                continue
            end
            s1_raw = 1.0 - mean([(yB[i] - yAB[i])^2 for i in valid_idx]) / (2.0 * var_y)
            st_raw = mean([(yA[i] - yAB[i])^2 for i in valid_idx]) / (2.0 * var_y)
            s1 = clamp(s1_raw, 0.0, 1.0)
            st = clamp(max(st_raw, s1), 0.0, 1.0)
            inter = max(0.0, st - s1)

            ee = [abs(yAB[i] - yA[i]) / max(1e-9, abs(B[i][j] - A[i][j]) / (ub[j] - lb[j])) for i in valid_idx]
            mu_star = mean(ee)

            push!(indices, Dict(
                "parameter" => split(paths[j], ".")[end],
                "path" => paths[j],
                "S1" => round(s1, digits=4),
                "ST" => round(st, digits=4),
                "interaction" => round(inter, digits=4),
                "mu_star" => round(mu_star, digits=4)
            ))
        end

        sort!(indices, by=x -> x["ST"], rev=true)

        return Dict(
            "status" => "ok",
            "elapsed_sec" => round(time() - t0, digits=2),
            "total_runs" => total_runs,
            "output_stats" => output_stats,
            "indices" => indices
        )
    catch err
        return error_response(err; default_tab="sensitivity")
    end
end

# =========================================================================
# 4. ESTATE-WIDE MULTI-BLOCK BATCH ROLLUP
# =========================================================================
@post "/api/batch-blocks" function(req::HTTP.Request)
    try
        t0 = time()
        payload = JSON3.read(read_body(req))
        template_params = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
        base_params = coerce_params(payload.parameters, template_params)
        base_meteo = prepare_meteo_df(payload.weather, "", "")

        db = load_db()
        blocks = get(db, "blocks", Any[])
        isempty(blocks) && error("No blocks in library.")

        vars_dict = Dict{Symbol,Tuple}(
            :Scene => (:lai,),
            :Plant => (:biomass_bunch_harvested, :leaf_area),
            :Soil => (:ftsw,)
        )

        n_b = length(blocks)
        rollup = Vector{Dict{String,Any}}(undef, n_b)

        Threads.@threads for i in 1:n_b
            b = blocks[i]
            p_b = deepcopy(base_params)
            lat = Float64(get(b, "latitude", 0.5))
            alt = Float64(get(b, "altitude", 50.0))
            set_nested_param!(p_b, "plot.latitude", lat)
            set_nested_param!(p_b, "plot.altitude", alt)

            s_start = string(get(b, "sim_start", ""))
            s_end = string(get(b, "sim_end", ""))
            m_b = copy(base_meteo)
            if !isempty(s_start)
                d1 = Date(first(s_start, 10))
                filter!(r -> r.date >= d1, m_b)
            end
            if !isempty(s_end)
                d2 = Date(first(s_end, 10))
                filter!(r -> r.date <= d2, m_b)
            end
            if nrow(m_b) == 0
                m_b = copy(base_meteo)
            end
            m_b.timestep .= 1:nrow(m_b)
            Weather(m_b)

            res = run_xpalm_core(p_b, m_b, vars_dict)
            kpis = compute_kpis(res)

            area_ha = Float64(get(b, "area_ha", 1.0))
            density = Float64(get(b, "density_palms_ha", 136))
            bunch_per_palm = get(get(get(kpis, "Plant", Dict()), "biomass_bunch_harvested", Dict()), "last", 0.0)
            bunch_val = bunch_per_palm === nothing ? 0.0 : Float64(bunch_per_palm)
            total_block_biomass = bunch_val * density * area_ha

            rollup[i] = Dict{String,Any}(
                "block_id" => string(b["id"]),
                "estate" => string(get(b, "estate", "")),
                "code" => string(get(b, "code", "")),
                "name" => string(get(b, "name", "")),
                "cultivar" => string(get(b, "cultivar", "")),
                "area_ha" => area_ha,
                "density" => density,
                "sim_days" => nrow(m_b),
                "max_lai" => get(get(get(kpis, "Scene", Dict()), "lai", Dict()), "max", nothing),
                "min_ftsw" => get(get(get(kpis, "Soil", Dict()), "ftsw", Dict()), "min", nothing),
                "bunch_per_palm" => round(bunch_val, digits=3),
                "estate_weighted_bunch" => round(total_block_biomass, digits=1)
            )
        end

        return Dict(
            "status" => "ok",
            "elapsed_sec" => round(time() - t0, digits=2),
            "rollup" => rollup
        )
    catch err
        return error_response(err; default_tab="site-library")
    end
end

# =========================================================================
# 5. PROJECT FILE MANAGER ENDPOINTS (~/xpalm-web/data/)
# =========================================================================
function safe_data_path(rel_path::AbstractString)
    clean = replace(string(rel_path), '\\' => '/')
    clean = lstrip(clean, '/')
    occursin("..", clean) && error("Path traversal not allowed.")
    full = abspath(joinpath(DATA_DIR, clean))
    base = abspath(DATA_DIR)
    startswith(full, base) || error("Access outside data directory denied.")
    return full, clean
end

@get "/api/files" function()
    try
        files = Dict{String,Any}[]
        for (root, _, fnames) in walkdir(DATA_DIR)
            for fname in fnames
                full = joinpath(root, fname)
                rel = replace(relpath(full, DATA_DIR), '\\' => '/')
                parts = split(rel, '/')
                cat = length(parts) > 1 ? parts[1] : "database"
                ext = lowercase(splitext(fname)[2])
                st = stat(full)
                preview = ""
                try
                    if st.size <= 512_000
                        raw = read(full, String)
                        preview = length(raw) > 220 ? first(raw, 220) * "…" : raw
                    else
                        preview = "($(round(st.size / 1024, digits=1)) KB binary/large JSON)"
                    end
                catch
                    preview = ""
                end
                push!(files, Dict{String,Any}(
                    "path" => rel,
                    "name" => fname,
                    "category" => cat,
                    "ext" => ext,
                    "size" => Int(st.size),
                    "modified_at" => Dates.format(Dates.unix2datetime(st.mtime), "yyyy-mm-dd HH:MM:SS"),
                    "preview" => preview
                ))
            end
        end
        sort!(files, by=x -> (x["category"], x["name"]))
        return Dict("status" => "ok", "categories" => collect(FILE_CATEGORIES), "files" => files)
    catch err
        return error_response(err; default_tab="files")
    end
end

@get "/api/files/read" function(req::HTTP.Request)
    try
        q = HTTP.queryparams(HTTP.URI(req.target))
        rel_path = get(q, "path", "")
        isempty(rel_path) && error("Missing 'path' query parameter.")
        full, clean = safe_data_path(rel_path)
        isfile(full) || error("File not found: $clean")
        st = stat(full)
        content = read(full, String)
        parts = split(clean, '/')
        cat = length(parts) > 1 ? parts[1] : "database"
        return Dict(
            "status" => "ok",
            "path" => clean,
            "name" => basename(full),
            "category" => cat,
            "ext" => lowercase(splitext(full)[2]),
            "size" => Int(st.size),
            "modified_at" => Dates.format(Dates.unix2datetime(st.mtime), "yyyy-mm-dd HH:MM:SS"),
            "content" => content
        )
    catch err
        return error_response(err; status=404, default_tab="files")
    end
end

@post "/api/files/save" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        cat = string(get(payload, "category", "scripts"))
        cat in FILE_CATEGORIES || error("Invalid category '$cat'. Must be one of $(join(FILE_CATEGORIES, ", ")).")
        fname = basename(string(get(payload, "filename", "")))
        isempty(fname) && error("Filename cannot be empty.")
        content = string(get(payload, "content", ""))

        rel = joinpath(cat, fname)
        full, clean = safe_data_path(rel)
        mkpath(dirname(full))
        write(full, content)
        st = stat(full)
        return Dict(
            "status" => "ok",
            "path" => clean,
            "name" => fname,
            "category" => cat,
            "size" => Int(st.size),
            "modified_at" => Dates.format(Dates.unix2datetime(st.mtime), "yyyy-mm-dd HH:MM:SS")
        )
    catch err
        return error_response(err; default_tab="files")
    end
end

@post "/api/files/rename" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        old_rel = string(payload["path"])
        new_name = basename(string(payload["new_name"]))
        isempty(new_name) && error("New filename cannot be empty.")
        old_full, old_clean = safe_data_path(old_rel)
        isfile(old_full) || error("File not found: $old_clean")
        basename(old_full) == "workstation_db.json" && error("Cannot rename core database file.")

        new_full = joinpath(dirname(old_full), new_name)
        mv(old_full, new_full; force=false)
        new_clean = replace(relpath(new_full, DATA_DIR), '\\' => '/')
        return Dict("status" => "ok", "path" => new_clean, "name" => new_name)
    catch err
        return error_response(err; default_tab="files")
    end
end

@post "/api/files/delete" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        rel = string(payload["path"])
        full, clean = safe_data_path(rel)
        basename(full) == "workstation_db.json" && error("Cannot delete core database file.")
        isfile(full) || error("File not found: $clean")
        rm(full)
        return Dict("status" => "ok", "deleted" => clean)
    catch err
        return error_response(err; default_tab="files")
    end
end

# =========================================================================
# 6. MATLAB-STYLE JULIA COMMAND WINDOW / REPL CONSOLE
# =========================================================================
@post "/api/console/eval" function(req::HTTP.Request)
    payload = JSON3.read(read_body(req), Dict{String,Any})
    code = string(get(payload, "code", ""))

    lock(CONSOLE_LOCK) do
        if haskey(payload, "parameters") && payload["parameters"] isa AbstractDict
            try
                tmpl = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
                p = coerce_params(payload["parameters"], tmpl)
                Core.eval(XPalmConsoleEnv, :(params = $p))
            catch
            end
        end
        if haskey(payload, "active_block") && payload["active_block"] isa AbstractDict
            try
                blk = Dict{String,Any}(string(k) => v for (k, v) in payload["active_block"])
                Core.eval(XPalmConsoleEnv, :(active_block = $blk))
            catch
            end
        end

        out_path, out_io = mktemp()
        err_path, err_io = mktemp()
        t_start = time_ns()
        eval_ok = true
        result_str = ""
        error_msg = ""

        try
            val = redirect_stdout(out_io) do
                redirect_stderr(err_io) do
                    Base.include_string(XPalmConsoleEnv, code, "CommandWindow")
                end
            end
            Core.eval(XPalmConsoleEnv, :(ans = $(QuoteNode(val))))
            if val !== nothing
                raw_repr = sprint(show, MIME("text/plain"), val)
                result_str = length(raw_repr) > 10000 ? first(raw_repr, 10000) * "\n… [truncated]" : raw_repr
            end
        catch err
            eval_ok = false
            error_msg = sprint(showerror, err)
        finally
            close(out_io)
            close(err_io)
        end

        elapsed_ms = round((time_ns() - t_start) / 1e6, digits=2)
        stdout_txt = isfile(out_path) ? read(out_path, String) : ""
        stderr_txt = isfile(err_path) ? read(err_path, String) : ""
        try rm(out_path; force=true) catch end
        try rm(err_path; force=true) catch end

        return Dict{String,Any}(
            "status" => eval_ok ? "ok" : "eval_error",
            "stdout" => stdout_txt,
            "stderr" => stderr_txt,
            "result" => result_str,
            "error" => error_msg,
            "elapsed_ms" => elapsed_ms,
            "workspace" => summarize_workspace()
        )
    end
end

function cors_middleware(handler)
    return function (req::HTTP.Request)
        headers = [
            "Access-Control-Allow-Origin" => "*",
            "Access-Control-Allow-Methods" => "GET, POST, PUT, DELETE, OPTIONS",
            "Access-Control-Allow-Headers" => "Content-Type, Authorization",
        ]
        if req.method == "OPTIONS"
            return HTTP.Response(200, headers, "")
        end
        resp = handler(req)
        for (k, v) in headers
            HTTP.setheader(resp, k => v)
        end
        return resp
    end
end

host = get(ENV, "XPALM_HOST", "100.118.172.58")
port = length(ARGS) >= 1 ? parse(Int, ARGS[1]) : parse(Int, get(ENV, "XPALM_PORT", "8088"))
println("ClimSmart XPalm Studio listening on ", host, ":", port)
flush(stdout)
serve(host=host, port=port, docs=true, middleware=[cors_middleware])
