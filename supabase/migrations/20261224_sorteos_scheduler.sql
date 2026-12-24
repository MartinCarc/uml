-- Ejecutar después de 20261224_sorteos_programados.sql.
begin;
create extension if not exists pg_cron with schema pg_catalog;
do $$
declare job bigint;
begin
 job:=cron.schedule('uml-raffles-draw','* * * * *','select public.raffle_run_due();');
 perform cron.alter_job(job,active:=true);
 if not public.raffle_scheduler_ready() then raise exception 'No se pudo habilitar el planificador de sorteos.';end if;
end $$;
commit;
select public.raffle_scheduler_ready() as sorteos_automaticos_configurados;
