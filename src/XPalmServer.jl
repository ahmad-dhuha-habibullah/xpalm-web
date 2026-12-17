module XPalmServer

function julia_main()::Cint
    try
        port = parse(Int, get(ENV, "XPALM_PORT", "8088"))
        host = get(ENV, "XPALM_HOST", "127.0.0.1")
        # Include your existing server logic from the app root
        app_root = get(ENV, "XPALM_APP_DIR", dirname(dirname(@__FILE__)))
        server_path = joinpath(app_root, "server.jl")
        if !isfile(server_path)
            server_path = joinpath(pwd(), "server.jl")
        end
        ENV["HOST"] = host
        ENV["PORT"] = string(port)
        Base.include(Main, server_path)
        return 0
    catch err
        @error "XPalmServer failed to start" exception=(err, catch_backtrace())
        return 1
    end
end

end
